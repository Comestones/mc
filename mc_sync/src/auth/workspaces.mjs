const has = (obj, key) => Object.hasOwn(obj, key);
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 128
  && !/[\u0000-\u001f\u007f]/.test(value) && !['__proto__','constructor','prototype'].includes(value);
const documentFields = `id, kind, attributes, created_at, updated_at`;
function document(row) {
  return { id: row.id, kind: row.kind, title: '', parentId: null, icon: null, coverImage: null,
    isArchived: false, isFavorite: false, ...row.attributes, createdAt: +row.created_at, updatedAt: +row.updated_at };
}
export function workspaceService(pool, AuthError) {
  async function member(identity, workspaceId) {
    if (!validId(workspaceId)) throw new AuthError(400);
    const result = await pool.query('SELECT 1 FROM mc_memberships WHERE workspace_id=$1 AND user_id=$2', [workspaceId, identity.userId]);
    if (!result.rowCount) throw new AuthError(403);
  }
  return {
    member,
    async documents(identity, workspaceId) {
      if (!validId(workspaceId)) throw new AuthError(400);
      const result = await pool.query(`WITH authorized_space AS (
          SELECT count(*)::integer AS member_count FROM mc_memberships m
          JOIN mc_users u ON u.id=m.user_id
          WHERE m.workspace_id=$1 AND u.disabled_at IS NULL
          HAVING bool_or(m.user_id=$2)
        )
        SELECT member_count, ${documentFields} FROM authorized_space
        LEFT JOIN mc_document_meta d ON d.workspace_id=$1 AND d.deleted_at IS NULL
        ORDER BY created_at,kind,id`, [workspaceId,identity.userId]);
      if (!result.rowCount) throw new AuthError(403);
      const documents = result.rows.filter(row => row.id !== null).map(document);
      return { documents, memberCount: result.rows[0].member_count };
    },
    async putDocument(identity, workspaceId, data) {
      await member(identity, workspaceId);
      if (!validId(data.id) || !['page','database'].includes(data.kind)) throw new AuthError(400);
      const attributes = {};
      for (const [field, max] of [['title',10000], ['icon',128], ['coverImage',2048], ['parentId',128]]) {
        if (!has(data, field)) continue;
        const value = data[field];
        if (value !== null && (typeof value !== 'string' || value.length > max || /[\u0000-\u001f\u007f]/.test(value))) throw new AuthError(400);
        if (field === 'title' && value === null) throw new AuthError(400);
        if (field === 'parentId' && value !== null && (!validId(value) || value === data.id)) throw new AuthError(400);
        if (field === 'coverImage' && value && !/^\/covers\/[A-Za-z0-9_-]+\.(?:webp|png|jpe?g|avif|svg)$/i.test(value) && !/^(https?:\/\/|attachment:[0-9a-f-]{36}$)/i.test(value)) throw new AuthError(400);
        attributes[field] = value;
      }
      for (const field of ['isArchived','isFavorite']) {
        if (!has(data, field)) continue;
        if (typeof data[field] !== 'boolean') throw new AuthError(400);
        attributes[field] = data[field];
      }
      const result = await pool.query(`INSERT INTO mc_document_meta AS m (workspace_id,kind,id,created_by,attributes)
        SELECT $1,$2,$3,$4,$5 FROM mc_memberships WHERE workspace_id=$1 AND user_id=$4
        ON CONFLICT (workspace_id,kind,id) DO UPDATE SET attributes=m.attributes || EXCLUDED.attributes,updated_at=now()
        WHERE m.deleted_at IS NULL RETURNING ${documentFields}`, [workspaceId,data.kind,data.id,identity.userId,JSON.stringify(attributes)]);
      if (!result.rowCount) throw new AuthError(410);
      return { document: document(result.rows[0]) };
    },
    async deleteDocument(identity, workspaceId, kind, id) {
      if (!validId(id)) throw new AuthError(400);
      await member(identity, workspaceId);
      const result = await pool.query(`UPDATE mc_document_meta SET deleted_at=COALESCE(deleted_at,now())
        WHERE workspace_id=$1 AND kind=$2 AND id=$3 AND EXISTS(SELECT 1 FROM mc_memberships WHERE workspace_id=$1 AND user_id=$4)`, [workspaceId,kind,id,identity.userId]);
      if (!result.rowCount) throw new AuthError(404);
      return { deleted: true };
    },
    async registerAttachment(identity, workspaceId, asset) {
      if (identity.expiresAt <= Date.now()) throw new AuthError(401);
      const inserted = await pool.query(`INSERT INTO mc_attachments (id,workspace_id,created_by,name,content_type,size_bytes)
        SELECT $1,$2,$3,$4,$5,$6 FROM mc_memberships m JOIN mc_users u ON u.id=m.user_id
        JOIN mc_sessions s ON s.user_id=u.id AND s.id=$7
        WHERE m.workspace_id=$2 AND m.user_id=$3 AND s.expires_at>now() AND s.revoked_at IS NULL AND u.disabled_at IS NULL`,
        [asset.id,workspaceId,identity.userId,asset.name,asset.contentType,asset.size,identity.id]);
      if (!inserted.rowCount) throw new AuthError(403);
    },
    async attachmentRegistered(id) {
      const result = await pool.query('SELECT 1 FROM mc_attachments WHERE id=$1', [id]);
      return result.rowCount > 0;
    },
    async attachment(identity, workspaceId, id) {
      await member(identity, workspaceId);
      const result = await pool.query(`SELECT id,name,content_type AS "contentType",size_bytes AS size
        FROM mc_attachments WHERE id=$1 AND workspace_id=$2`, [id,workspaceId]);
      if (!result.rowCount) throw new AuthError(404);
      return result.rows[0];
    },
  };
}
