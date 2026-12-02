import { createReadStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { AuthError } from './auth/service.mjs';

export const MAX_ATTACHMENT = 20 * 1024 * 1024;
export function s3Config(env) {
  if (!Object.keys(env).some(key => key.startsWith('MC_S3_') && env[key])) return undefined;
  if (!env.MC_S3_BUCKET || !env.MC_S3_REGION) throw new Error('Set MC_S3_BUCKET and MC_S3_REGION');
  if (!!env.MC_S3_ACCESS_KEY_ID !== !!env.MC_S3_SECRET_ACCESS_KEY) throw new Error('Incomplete S3 credentials');
  if (env.MC_S3_FORCE_PATH_STYLE && !['true','false'].includes(env.MC_S3_FORCE_PATH_STYLE)) throw new Error('Invalid MC_S3_FORCE_PATH_STYLE');
  if (env.MC_S3_ENDPOINT) {
    const url = new URL(env.MC_S3_ENDPOINT);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Invalid MC_S3_ENDPOINT');
  }
  return { bucket: env.MC_S3_BUCKET, region: env.MC_S3_REGION, endpoint: env.MC_S3_ENDPOINT || undefined,
    forcePathStyle: env.MC_S3_FORCE_PATH_STYLE === 'true',
    credentials: env.MC_S3_ACCESS_KEY_ID ? { accessKeyId: env.MC_S3_ACCESS_KEY_ID, secretAccessKey: env.MC_S3_SECRET_ACCESS_KEY } : undefined };
}
export function createAttachments({bucket, ...config}) {
  const s3 = new S3Client({ requestChecksumCalculation:'WHEN_REQUIRED', responseChecksumValidation:'WHEN_REQUIRED', ...config });
  const key = (workspace, id) => ({ Bucket: bucket, Key: `workspaces/${encodeURIComponent(workspace)}/${id}` });
  return {
    async upload(auth, identity, workspace, request, filename) {
      await auth.member(identity, workspace);
      if (!filename || filename.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(filename) || ['.', '..'].includes(filename)) throw new AuthError(400);
      if (Number(request.headers['content-length']) > MAX_ATTACHMENT) throw new AuthError(413);
      const mime = (request.headers['content-type'] || 'application/octet-stream').split(';')[0].toLowerCase().trim();
      if (mime.length > 128 || !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mime)) throw new AuthError(415);
      const asset = { id: randomUUID(), name: filename, contentType: mime, size: 0 };
      const directory = await mkdtemp(join(tmpdir(), 'mc-upload-'));
      const path = join(directory, 'payload');
      try {
        const file = await open(path, 'wx', 0o600);
        try {
          request.setTimeout(30000, () => request.destroy());
          for await (const chunk of request.iterator({destroyOnReturn:false})) {
            asset.size += chunk.length;
            if (asset.size > MAX_ATTACHMENT) { request.resume(); throw new AuthError(413); }
            await file.writeFile(chunk);
          }
        } finally { request.setTimeout(0); await file.close(); }
        const stream = createReadStream(path);
        const object = key(workspace, asset.id);
        try {
          await s3.send(new PutObjectCommand({ ...object, Body: stream, ContentLength: asset.size, ContentType: mime }));
        } catch (error) {
          await s3.send(new DeleteObjectCommand(object)).catch(() => {});
          throw error;
        } finally { stream.destroy(); }
        try {
          await auth.registerAttachment(identity, workspace, asset);
        } catch (error) {
          // A connection can fail after SQL commit. Remove the object only after
          // confirming that it has no catalog row, so committed downloads stay valid.
          const committed = await auth.attachmentRegistered(asset.id);
          if (!committed) {
            await s3.send(new DeleteObjectCommand(object));
            throw error;
          }
        }
        return asset;
      } finally { await rm(directory, {recursive:true, force:true}); }
    },
    async download(auth, identity, workspace, id, response) {
      if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) throw new AuthError(404);
      const asset = await auth.attachment(identity, workspace, id);
      const object = await s3.send(new GetObjectCommand(key(workspace, id)));
      response.writeHead(200, {'Content-Type':asset.contentType,'Content-Length':asset.size,'X-Content-Type-Options':'nosniff',
        'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(asset.name).replace(/['()*]/g, ch=>'%'+ch.charCodeAt(0).toString(16)),
        'Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; sandbox"});
      await pipeline(object.Body, response);
    },
    close() { s3.destroy(); },
  };
}
