import sqlite3 from 'sqlite3';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = process.env.DB_PATH || join(__dirname, '../data.db');

// Ensure parent directory exists
const dbDir = dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

let resolveDbReady;
let rejectDbReady;
export const dbReady = new Promise((resolve, reject) => {
  resolveDbReady = resolve;
  rejectDbReady = reject;
});

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error opening database:', err);
    rejectDbReady(err);
  } else {
    console.log('Database connected successfully at:', dbPath);
    db.serialize(() => {
      db.run('PRAGMA journal_mode = WAL');
      db.run('PRAGMA busy_timeout = 30000');
      initDb();
    });
  }
});

function initDb() {
  db.serialize(() => {
    db.run(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        status TEXT DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS leads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id INTEGER DEFAULT 1,
        brand_name TEXT NOT NULL,
        phone TEXT,
        website TEXT,
        facebook TEXT,
        address TEXT,
        ward TEXT,
        district TEXT,
        city TEXT,
        campaign_name TEXT DEFAULT 'Mặc định',
        verification_status TEXT DEFAULT 'unverified',
        verification_notes TEXT,
        zalo_status TEXT DEFAULT 'pending',
        zalo_notes TEXT,
        sheet_sync_status TEXT DEFAULT 'pending',
        assigned_zalo_account_id INTEGER,
        zalo_followup_stage INTEGER DEFAULT 0,
        last_followup_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        transfer_count INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(workspace_id, phone)
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS configs_new (
        workspace_id INTEGER DEFAULT 1,
        key TEXT,
        value TEXT,
        PRIMARY KEY (workspace_id, key)
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS scheduler_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id INTEGER DEFAULT 1,
        keyword TEXT NOT NULL,
        location TEXT NOT NULL,
        campaign_name TEXT DEFAULT 'Mặc định',
        status TEXT DEFAULT 'pending',
        leads_found INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Moved index creation to after alter table

    db.run(`
      CREATE TABLE IF NOT EXISTS zalo_chat_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id INTEGER DEFAULT 1,
        lead_id INTEGER NOT NULL,
        sender TEXT NOT NULL,
        message TEXT NOT NULL,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
        zalo_account_id INTEGER,
        FOREIGN KEY(lead_id) REFERENCES leads(id)
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS zalo_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id INTEGER DEFAULT 1,
        phone TEXT,
        display_name TEXT,
        session_dir TEXT NOT NULL,
        status TEXT DEFAULT 'disconnected',
        custom_name TEXT,
        assigned_regions TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(workspace_id, phone)
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id INTEGER DEFAULT 1,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'staff',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS knowledge_base (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id INTEGER DEFAULT 1,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS lead_transfer_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id INTEGER DEFAULT 1,
        lead_id INTEGER NOT NULL,
        from_account_id INTEGER,
        to_account_id INTEGER,
        reason TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Migrations
    db.run("INSERT OR IGNORE INTO workspaces (id, name) VALUES (1, 'Default Workspace')");
    
    // Add workspace_id columns to existing tables if missing
    ['leads', 'scheduler_queue', 'zalo_chat_logs', 'zalo_accounts', 'users', 'knowledge_base', 'lead_transfer_logs'].forEach(table => {
      db.run(`ALTER TABLE ${table} ADD COLUMN workspace_id INTEGER DEFAULT 1`, (err) => {});
    });

    db.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduler_queue_workspace_keyword_location
      ON scheduler_queue (workspace_id, keyword, location)
    `, () => {});

    db.run("ALTER TABLE zalo_accounts ADD COLUMN custom_name TEXT", (err) => {});
    db.run("ALTER TABLE zalo_accounts ADD COLUMN assigned_regions TEXT", (err) => {});
    db.run("ALTER TABLE leads ADD COLUMN zalo_followup_stage INTEGER DEFAULT 0", (err) => {});
    db.run("ALTER TABLE leads ADD COLUMN last_followup_at DATETIME", (err) => {
      if (!err) {
        db.run("UPDATE leads SET last_followup_at = CURRENT_TIMESTAMP WHERE last_followup_at IS NULL");
      }
    });
    db.run("ALTER TABLE leads ADD COLUMN transfer_count INTEGER DEFAULT 0", (err) => {});

    // Migrate configs table
    db.run("SELECT name FROM sqlite_master WHERE type='table' AND name='configs'", (err, row) => {
      if (row) {
        db.run("INSERT OR IGNORE INTO configs_new (workspace_id, key, value) SELECT 1, key, value FROM configs", (err) => {
          if (!err) {
            db.run("DROP TABLE configs");
            db.run("ALTER TABLE configs_new RENAME TO configs");
            insertDefaultConfigs();
          }
        });
      } else {
        db.run("ALTER TABLE configs_new RENAME TO configs", () => {
          insertDefaultConfigs();
        });
      }
    });
    
    function insertDefaultConfigs() {
      const defaults = [
        ['n8n_webhook_token', 'n8n_zalo_secure_token_2026'],
        ['n8n_chatbot_webhook_url', ''],
        ['smtp_host', 'smtp.gmail.com'],
        ['smtp_port', '587'],
        ['smtp_user', ''],
        ['smtp_pass', ''],
        ['smtp_from', ''],
        ['report_receiver', ''],
        ['email_reporting_enabled', 'false'],
        ['zalo_campaign_status', 'idle'],
        ['groq_api_key', ''],
        ['gemini_api_key', ''],
        ['chatbot_enabled', 'false'],
        ['chatbot_inscope_keywords', 'sơn mài, di sản, tranh, gốm, mỹ nghệ, mỹ thuật, thêu, hội họa, triển lãm, hội viên, đăng ký, bình chọn, website'],
        ['chatbot_canned_replies', '["Dạ, hiện tại em chưa rõ câu hỏi của anh/chị. Anh/chị cần hỗ trợ thông tin gì về Hành trình Trăm năm Di sản Sơn mài ạ?", "Dạ em chưa hiểu rõ ý anh/chị. Anh/chị có thể nói rõ hơn về thông tin anh/chị đang quan tâm trong dự án Trăm năm Di sản không ạ?"]'],
        ['zalo_day1_template', 'Dạ em chào anh/chị, không biết anh/chị đã xem qua lời mời tham gia Hành trình Trăm năm Di sản Sơn mài bên em gửi chưa ạ?'],
        ['zalo_day3_template', 'Em chào anh/chị, em gửi lại thông tin quyền lợi hội viên viết bài miễn phí trên trang dự án Trăm năm Di sản. Không biết anh/chị có tiện trao đổi không ạ?']
      ];
      
      defaults.forEach(([k, v]) => {
        db.run("INSERT OR IGNORE INTO configs (workspace_id, key, value) VALUES (1, ?, ?)", [k, v], () => {});
      });
      db.run("INSERT OR IGNORE INTO users (workspace_id, username, password, role) VALUES (1, 'admin', 'Toluckphattrien2026', 'admin')", () => {});
      
      db.run("SELECT 1", () => {
        resolveDbReady();
      });
    }
  });
}

// Promisified database functions
export function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

export function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

export function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

export function normalizePhone(phoneStr) {
  if (!phoneStr) return '';
  let clean = String(phoneStr).toLowerCase();
  
  // 1. Remove extension suffixes
  clean = clean.replace(/(?:\b(?:ext(?:ension)?|máy\s*lẻ|máy\s*nhánh|lẻ|line|ep)\b\.?\s*\d+)/i, '');
  clean = clean.replace(/(?:\s+x\s*\d+)/i, '');

  // 2. Remove bracketed zero
  clean = clean.replace(/\(\s*0\s*\)/g, '');
  clean = clean.replace(/\[\s*0\s*\]/g, '');

  // 3. Extract only digits
  let digits = clean.replace(/\D/g, '');
  if (!digits) return '';

  // 4. Handle double zero prefix
  if (digits.startsWith('0084')) {
    digits = digits.slice(2);
  }

  // 5. Handle Vietnam country code and redundant zeroes
  if (digits.startsWith('840')) {
    digits = '0' + digits.slice(3);
  } else if (digits.startsWith('84')) {
    digits = '0' + digits.slice(2);
  }

  // 6. Handle domestic double zero prefix
  if (digits.startsWith('00')) {
    digits = '0' + digits.replace(/^0+/, '');
  }

  return digits;
}

export async function saveLeadWithDeduplication(lead, workspace_id = 1, logCallback = console.log) {
  const cleanBrand = lead.brand_name ? lead.brand_name.trim() : '';
  if (!cleanBrand) return { success: false, reason: 'empty_brand' };

  const normalizedPhone = normalizePhone(lead.phone);
  const cleanAddress = lead.address ? lead.address.trim() : '';

  try {
    // 1. Check if phone exists in leads table.
    if (normalizedPhone) {
      const dupPhone = await get("SELECT id, brand_name FROM leads WHERE workspace_id = ? AND phone = ?", [workspace_id, normalizedPhone]);
      if (dupPhone) {
        logCallback(`[Deduplication] SĐT "${normalizedPhone}" đã tồn tại trên ID ${dupPhone.id} ("${dupPhone.brand_name}"). Bỏ qua.`);
        return { success: false, reason: 'phone_exists' };
      }
    }

    // 2. Check if brand_name and address exists as a pair (Case-Insensitive).
    const dupPlace = await get(
      `SELECT id, phone 
       FROM leads 
       WHERE workspace_id = ? AND LOWER(brand_name) = LOWER(?) 
         AND (LOWER(address) = LOWER(?) OR (address IS NULL AND ? = ''))`,
      [workspace_id, cleanBrand, cleanAddress, cleanAddress]
    );

    if (dupPlace) {
      const existingPhone = normalizePhone(dupPlace.phone);
      if (normalizedPhone && normalizedPhone !== existingPhone) {
        logCallback(`[Deduplication] Trùng thương hiệu & địa điểm nhưng có SĐT mới. Cập nhật ID ${dupPlace.id}.`);
        await run(
          `UPDATE leads 
           SET phone = COALESCE(?, phone), 
               website = COALESCE(?, website), 
               facebook = COALESCE(?, facebook), 
               ward = COALESCE(?, ward), 
               district = COALESCE(?, district), 
               city = COALESCE(?, city), 
               verification_status = ?, 
               verification_notes = COALESCE(?, verification_notes, 'Cập nhật SĐT từ trình cào'), 
               zalo_status = 'pending', 
               campaign_name = COALESCE(?, campaign_name),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND workspace_id = ?`,
          [
            normalizedPhone || null,
            lead.website || null,
            lead.facebook || null,
            lead.ward || null,
            lead.district || null,
            lead.city || null,
            lead.verification_status === 'rejected' ? 'rejected' : 'unverified',
            lead.verification_notes || null,
            lead.campaign_name || 'Mặc định',
            dupPlace.id,
            workspace_id
          ]
        );
        return { success: true, action: 'updated', id: dupPlace.id };
      } else {
        logCallback(`[Deduplication] Trùng thương hiệu & địa điểm. Bỏ qua.`);
        return { success: false, reason: 'duplicate_place' };
      }
    }

    // 3. New insert
    const res = await run(
      `INSERT INTO leads (workspace_id, brand_name, phone, website, facebook, address, ward, district, city, campaign_name, verification_status, verification_notes, zalo_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [
        workspace_id,
        cleanBrand,
        normalizedPhone || null,
        lead.website || null,
        lead.facebook || null,
        cleanAddress || null,
        lead.ward || null,
        lead.district || null,
        lead.city || null,
        lead.campaign_name || 'Mặc định',
        lead.verification_status === 'rejected' ? 'rejected' : 'unverified',
        lead.verification_notes || null
      ]
    );
    return { success: true, action: 'inserted', id: res.id };
  } catch (err) {
    if (err.message && (err.message.includes('UNIQUE constraint failed') || err.code === 'SQLITE_CONSTRAINT')) {
      logCallback(`[Deduplication] Lỗi ràng buộc duy nhất (Unique constraint): ${err.message}`);
      return { success: false, reason: 'phone_exists' };
    }
    throw err;
  }
}

export default db;
