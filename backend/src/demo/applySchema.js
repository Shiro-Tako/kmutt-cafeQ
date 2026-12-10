import { readFile } from 'node:fs/promises';

export async function applySchema(connection) {
  const sql = await readFile(new URL('../../../database/schema.sql', import.meta.url), 'utf8');
  for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
    await connection.query(statement);
  }

  const [columns] = await connection.query(
    'SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()',
  );
  const hasColumn = (table, column) => columns.some((row) =>
    row.table_name.toLowerCase() === table.toLowerCase() && row.column_name === column,
  );
  if (!hasColumn('users', 'phone')) {
    await connection.query('ALTER TABLE users ADD COLUMN phone VARCHAR(30)');
  }
  if (hasColumn('Customer', 'phone')) {
    await connection.query('UPDATE users AS u JOIN Customer AS c ON c.customer_id = u.id SET u.phone = c.phone WHERE u.phone IS NULL AND c.phone IS NOT NULL');
  }

  const [queueKeys] = await connection.query(
    'SELECT CONSTRAINT_NAME AS name, REFERENCED_TABLE_NAME AS parent FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = ? AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL',
    ['queue', 'order_id'],
  );
  const legacyKey = queueKeys.find((key) => key.parent.toLowerCase() === 'order');
  if (legacyKey) {
    // Retain the original constraint until MySQL validates the new one.
    if (!queueKeys.some((key) => key.parent.toLowerCase() === 'orders')) {
      await connection.query('ALTER TABLE Queue ADD CONSTRAINT queue_order_fk FOREIGN KEY (order_id) REFERENCES orders(id)');
    }
    await connection.query('ALTER TABLE Queue DROP FOREIGN KEY ??', [legacyKey.name]);
  }

  // Older installations can have orders from before Queue was introduced.
  await connection.query(`
    INSERT INTO Queue (queue_id, order_id, cafe_id, queue_number, queue_date, status)
    WITH missing AS (
      SELECT o.id, o.cafe_id, o.status, o.created_at,
        DATE(DATE_ADD(STR_TO_DATE(LEFT(o.created_at, 19), '%Y-%m-%dT%H:%i:%s'), INTERVAL 7 HOUR)) AS queue_date
      FROM orders AS o LEFT JOIN Queue AS q ON q.order_id = o.id
      WHERE q.order_id IS NULL
    ),
    latest AS (
      SELECT cafe_id, queue_date, MAX(queue_number) AS last_number
      FROM Queue GROUP BY cafe_id, queue_date
    )
    SELECT m.id, m.id, m.cafe_id,
      COALESCE(l.last_number, 0) + ROW_NUMBER() OVER (PARTITION BY m.cafe_id, m.queue_date ORDER BY m.created_at, m.id),
      m.queue_date, m.status
    FROM missing AS m LEFT JOIN latest AS l ON l.cafe_id = m.cafe_id AND l.queue_date = m.queue_date
  `);

  if (hasColumn('Staff', 'password_hash')) {
    await connection.query('ALTER TABLE Staff DROP COLUMN name, DROP COLUMN email, DROP COLUMN password_hash');
  }
}
