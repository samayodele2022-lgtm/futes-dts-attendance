const { createClient } = require('@libsql/client');

let client;

function getDb() {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL;
    const authToken = process.env.TURSO_AUTH_TOKEN;

    if (!url || !authToken) {
      throw new Error('Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN');
    }

    client = createClient({ url, authToken });
  }

  return client;
}

async function queryAll(sql, args = []) {
  const db = getDb();
  const res = await db.execute({ sql, args });
  return res.rows;
}

async function queryOne(sql, args = []) {
  const rows = await queryAll(sql, args);
  return rows[0] || null;
}

async function runQuery(sql, args = []) {
  const db = getDb();
  return db.execute({ sql, args });
}

module.exports = {
  getDb,
  queryAll,
  queryOne,
  runQuery,
};
