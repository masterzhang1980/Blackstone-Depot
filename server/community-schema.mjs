// Additive tables: listener credentials and existing content remain untouched.
const tables = [
 ['listener_restrictions', 'account_id VARCHAR(36) PRIMARY KEY, banned_until BIGINT NOT NULL DEFAULT 0, muted_until BIGINT NOT NULL DEFAULT 0, reason TEXT NOT NULL, updated_at BIGINT NOT NULL, revision INT NOT NULL'],
 ['community_content', "id VARCHAR(36) PRIMARY KEY, kind VARCHAR(8) NOT NULL, parent_id VARCHAR(36) NOT NULL, board VARCHAR(24) NOT NULL, author_id VARCHAR(36) NOT NULL, title VARCHAR(120) NOT NULL, body TEXT NOT NULL, images LONGTEXT NOT NULL, event_data TEXT NOT NULL, event_at BIGINT NOT NULL DEFAULT 0, is_original INT NOT NULL DEFAULT 0, status VARCHAR(16) NOT NULL, reason TEXT NOT NULL, pinned_at BIGINT NOT NULL DEFAULT 0, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, revision INT NOT NULL"],
 ['community_likes', 'post_id VARCHAR(36) NOT NULL, account_id VARCHAR(36) NOT NULL, PRIMARY KEY(post_id,account_id)'],
 ['community_words', 'id VARCHAR(36) PRIMARY KEY, term VARCHAR(100) NOT NULL, normalized VARCHAR(100) NOT NULL UNIQUE, action VARCHAR(12) NOT NULL, enabled INT NOT NULL, revision INT NOT NULL'],
 ['community_reports', 'id VARCHAR(36) PRIMARY KEY, content_id VARCHAR(36) NOT NULL, account_id VARCHAR(36) NOT NULL, reason TEXT NOT NULL, status VARCHAR(16) NOT NULL, created_at BIGINT NOT NULL, UNIQUE(content_id,account_id)'],
 ['station_messages', 'id VARCHAR(36) PRIMARY KEY, sender VARCHAR(254) NOT NULL, recipient VARCHAR(36) NOT NULL, title VARCHAR(120) NOT NULL, body TEXT NOT NULL, created_at BIGINT NOT NULL, recipient_count BIGINT NOT NULL, request_hash VARCHAR(64) NOT NULL'],
 ['message_receipts', 'message_id VARCHAR(36) NOT NULL, account_id VARCHAR(36) NOT NULL, read_at BIGINT NOT NULL DEFAULT 0, PRIMARY KEY(message_id,account_id)'],
 ['moderation_audit', 'id VARCHAR(36) PRIMARY KEY, at BIGINT NOT NULL, actor VARCHAR(254) NOT NULL, action VARCHAR(32) NOT NULL, target VARCHAR(36) NOT NULL, board VARCHAR(24) NOT NULL, detail TEXT NOT NULL'],
];
const indexes = [
 ['community_board', 'community_content', 'board,status,kind,created_at'],
 ['community_parent', 'community_content', 'parent_id,status,created_at'],
 ['community_author', 'community_content', 'author_id,kind,created_at'],
 ['inbox_account', 'message_receipts', 'account_id,read_at'],
 ['moderation_board', 'moderation_audit', 'board,at'],
];
export const communitySqliteSchema = tables.map(([name, columns]) => `CREATE TABLE IF NOT EXISTS ${name} (${columns});`).join('\n') + '\n' + indexes.map(([name, table, columns]) => `CREATE INDEX IF NOT EXISTS ${name} ON ${table}(${columns});`).join('\n');
export const communityMysqlSchema = tables.map(([name, columns]) => `CREATE TABLE IF NOT EXISTS ${name} (${columns}${indexes.filter(i=>i[1]===name).map(([index,,fields])=>`, INDEX ${index}(${fields})`).join('')}) ENGINE=InnoDB`);
export async function assertAccountAllowed(db, id, writing = false) {
 const row = await db.prepare('SELECT * FROM listener_restrictions WHERE account_id=?').get(id);
 const now = Date.now(), active = until => Number(until) === -1 || Number(until) > now;
 if (row && (active(row.banned_until) || writing && active(row.muted_until))) throw Object.assign(new Error(active(row.banned_until) ? 'ACCOUNT_BANNED' : 'ACCOUNT_MUTED'), {status:403});
 return row;
}
