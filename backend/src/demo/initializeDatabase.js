// สร้างหรืออัปเกรดโครงสร้าง MySQL ของแอป
import 'dotenv/config';
import { pool } from '../config/database.js';
import { applySchema } from './applySchema.js';
const connection = await pool.getConnection();
try {
  await applySchema(connection);
  console.log('CafeQ schema is ready.');
} finally {
  connection.release();
  await pool.end();
}
