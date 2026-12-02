import { useEffect, useState } from 'react';
import { coverPrefix, readAttachment, workspaceIdentity } from './attachments';

interface Props {
  source: string;
  alt: string;
  className?: string;
}

// The download endpoint may intentionally serve octet-stream. Inspect raster headers before preview.
export async function rasterType(blob: Blob) {
  const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  const starts = (...signature: number[]) => signature.every((byte, i) => bytes[i] === byte);
  const tag = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png';
  if (starts(255, 216, 255)) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(tag(0, 6))) return 'image/gif';
  if (tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP') return 'image/webp';
  if (tag(4, 8) === 'ftyp' && ['avif', 'avis'].includes(tag(8, 12))) return 'image/avif';
  if (tag(0, 2) === 'BM') return 'image/bmp';
  throw new Error('此附件不支持图片预览。');
}

export function useImageSource(source: string): { url?: string; status?: string } {
  const identity = workspaceIdentity();
  const key = identity + '/' + source;
  const [state, setState] = useState<{ key: string; url?: string; error?: string }>();
  const isAttachment = source.startsWith(coverPrefix);
  useEffect(() => {
    if (!isAttachment) return;
    const controller = new AbortController();
    let url = '';
    void readAttachment(source.slice(coverPrefix.length), controller.signal).then(async blob => {
      if (controller.signal.aborted) return;
      const mime = await rasterType(blob);
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob.slice(0, blob.size, mime));
      setState({ key, url });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ key, error: error.message });
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [source, key, isAttachment]);

  if (isAttachment) {
    if (state?.key === key && state.url) return { url: state.url };
    return { status: state?.key === key && state.error || '正在读取图片…' };
  }
  return /^(https?:\/\/|\/covers\/)/.test(source) ? { url: source } : {};
}

export function AssetImage({ source, alt, className }: Props) {
  const image = useImageSource(source);
  if (image.status) return <span role="status">{image.status}</span>;
  return image.url ? <img src={image.url} alt={alt} className={className} referrerPolicy="no-referrer" /> : null;
}
