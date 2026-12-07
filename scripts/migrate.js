const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

async function getConnection() {
  return await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'phpmyadmin',
    password: process.env.DB_PASSWORD || 'password',
    database: process.env.DB_NAME || 'cheque_mate_db',
    multipleStatements: true
  });
}

async function ensureMigrationsTable(conn) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS migrations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(255) NOT NULL UNIQUE,
      batch INT NOT NULL,
      executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
  `);
}

async function getExecutedMigrations(conn) {
  const [rows] = await conn.query('SELECT name, batch, executed_at FROM migrations ORDER BY id ASC');
  return rows;
}

async function getNextBatchNumber(conn) {
  const [[{ maxBatch }]] = await conn.query('SELECT COALESCE(MAX(batch), 0) AS maxBatch FROM migrations');
  return maxBatch + 1;
}

function getMigrationFiles() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter(file => file.endsWith('.sql'))
    .sort();
}

async function runUp() {
  console.log('\n🚀 Running Database Migrations...');
  const conn = await getConnection();

  try {
    await ensureMigrationsTable(conn);
    const executedRows = await getExecutedMigrations(conn);
    const executedNames = new Set(executedRows.map(r => r.name));
    const allFiles = getMigrationFiles();
    const pendingFiles = allFiles.filter(f => !executedNames.has(f));

    if (pendingFiles.length === 0) {
      console.log('✨ Nothing to migrate. Database is already up to date!\n');
      return;
    }

    const batch = await getNextBatchNumber(conn);
    console.log(`📦 Batch ${batch}: ${pendingFiles.length} migration(s) to run.\n`);

    for (const file of pendingFiles) {
      process.stdout.write(`⏳ Migrating: ${file} ... `);
      const filePath = path.join(MIGRATIONS_DIR, file);
      const sqlContent = fs.readFileSync(filePath, 'utf8');

      // Execute SQL content
      await conn.query(sqlContent);

      // Record migration
      await conn.query('INSERT INTO migrations (name, batch) VALUES (?, ?)', [file, batch]);
      console.log('✅ DONE');
    }

    console.log('\n🎉 All migrations completed successfully!\n');
  } catch (err) {
    console.error('\n❌ Migration failed:', err.message);
    process.exit(1);
  } finally {
    await conn.end();
  }
}

async function runStatus() {
  console.log('\n📊 Migration Status:\n');
  const conn = await getConnection();

  try {
    await ensureMigrationsTable(conn);
    const executedRows = await getExecutedMigrations(conn);
    const executedMap = new Map(executedRows.map(r => [r.name, r]));
    const allFiles = getMigrationFiles();

    console.table(allFiles.map(file => {
      const executed = executedMap.get(file);
      return {
        Migration: file,
        Status: executed ? 'APPLIED' : 'PENDING',
        Batch: executed ? executed.batch : '-',
        ExecutedAt: executed ? new Date(executed.executed_at).toLocaleString() : '-'
      };
    }));
    console.log('');
  } catch (err) {
    console.error('❌ Status check failed:', err.message);
  } finally {
    await conn.end();
  }
}

async function runFresh() {
  console.log('\n⚠️  Dropping all tables and re-running migrations from scratch...');
  const conn = await getConnection();

  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    const [tables] = await conn.query('SHOW TABLES');
    const tableKey = Object.keys(tables[0] || {})[0];

    for (const t of tables) {
      const tableName = t[tableKey];
      await conn.query(`DROP TABLE IF EXISTS \`${tableName}\``);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    console.log('🧹 Cleaned up existing database tables.\n');

    await runUp();
  } catch (err) {
    console.error('❌ Fresh migration failed:', err.message);
    process.exit(1);
  } finally {
    await conn.end();
  }
}

// CLI Command Router
const command = process.argv[2] || 'up';

switch (command) {
  case 'up':
    runUp();
    break;
  case 'status':
    runStatus();
    break;
  case 'fresh':
    runFresh();
    break;
  default:
    console.log(`Unknown command: ${command}`);
    console.log('Usage: node scripts/migrate.js [up | status | fresh]');
    process.exit(1);
}
