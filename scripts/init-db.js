import dotenv from "dotenv";
import pg from "pg";
import { readFileSync } from "node:fs";
import { join } from "node:path";

dotenv.config();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("Missing required environment variable: DATABASE_URL");
}

const { Pool } = pg;
const pool = new Pool({ connectionString: databaseUrl });

try {
  const sql = readFileSync(join(process.cwd(), "database", "schema.sql"), "utf8");
  await pool.query(sql);
  console.log("Database schema initialized.");
} finally {
  await pool.end();
}
