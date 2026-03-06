const Database = require('better-sqlite3');
const path = require('path');

const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'santander.db');

// Ensure the directory for the database exists
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    initializeDatabase();
  }
  return db;
}

function initializeDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('consulta', 'captura', 'admin')),
      full_name TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS folios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folio TEXT UNIQUE NOT NULL,
      estado TEXT NOT NULL DEFAULT 'Registrado',
      comentarios TEXT DEFAULT '',
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS caratula_negocios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folio_id INTEGER NOT NULL UNIQUE,
      region TEXT,
      nombre_director TEXT,
      nombre_ejecutivo TEXT,
      buc TEXT,
      sucursal TEXT,
      mnemo TEXT,
      codigo_empresa TEXT,
      tipo_producto TEXT,
      contrato_altair TEXT,
      razon_social TEXT,
      actividad_giro TEXT,
      rfc TEXT,
      campo_x TEXT,
      duracion_sociedad TEXT,
      contacto_empresa TEXT,
      telefonos TEXT,
      correo_contacto TEXT,
      tipo_contrato TEXT,
      producto TEXT,
      con_garantia TEXT,
      aforo_porcentaje TEXT,
      tramite_sig TEXT,
      numero_garantia TEXT,
      obligados_solidarios TEXT,
      fiador TEXT,
      personales_sociedades TEXT,
      monto_linea TEXT,
      margen TEXT,
      comisiones TEXT,
      vigencia_linea TEXT,
      plazo_disposicion TEXT,
      aforo TEXT,
      FOREIGN KEY (folio_id) REFERENCES folios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS acta_constitutiva (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folio_id INTEGER NOT NULL UNIQUE,
      numero TEXT,
      lugar_fecha_acta TEXT,
      nombre_notario TEXT,
      numero_notario TEXT,
      numero_registro_publico TEXT,
      lugar_fecha_registro TEXT,
      FOREIGN KEY (folio_id) REFERENCES folios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS acta_poderes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folio_id INTEGER NOT NULL UNIQUE,
      numero TEXT,
      lugar_fecha_acta TEXT,
      nombre_notario TEXT,
      numero_notario TEXT,
      numero_registro_publico TEXT,
      lugar_fecha_registro TEXT,
      tipo_poder TEXT,
      nombre_identificacion TEXT,
      FOREIGN KEY (folio_id) REFERENCES folios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS contrato_tipo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folio_id INTEGER NOT NULL UNIQUE,
      tipo_contrato TEXT CHECK(tipo_contrato IN ('JUR-164', 'JUR-875')),
      FOREIGN KEY (folio_id) REFERENCES folios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS jur164 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folio_id INTEGER NOT NULL UNIQUE,
      fecha TEXT,
      apoderado_banco_1 TEXT,
      apoderado_banco_2 TEXT,
      razon_social TEXT,
      servicio_banca_electronica TEXT,
      numero_contrato_banca TEXT,
      actividad_giro TEXT,
      rfc_cliente TEXT,
      rfc_obligado TEXT,
      codigo_cliente_buc TEXT,
      nacionalidad TEXT,
      entidad_federativa TEXT,
      telefono TEXT,
      representado_por_cliente TEXT,
      fiadores_nacionalidad TEXT,
      fiadores_rfc TEXT,
      fiadores_regimen_matrimonial TEXT,
      fiadores_representado_por TEXT,
      moneda TEXT,
      cuenta_cheques TEXT,
      monto_contrato_numero TEXT,
      monto_contrato_letra TEXT,
      condiciones_especiales TEXT,
      condiciones_operacion TEXT,
      ampliacion_documentos TEXT,
      dias_max_ampliacion TEXT,
      puntos_adicionales_ampliacion TEXT,
      dias_anticipacion_cargo TEXT,
      tipo_cargo TEXT,
      FOREIGN KEY (folio_id) REFERENCES folios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS jur875 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folio_id INTEGER NOT NULL UNIQUE,
      fecha TEXT,
      representante_banco_1 TEXT,
      representante_banco_2 TEXT,
      razon_social TEXT,
      servicio_banca_electronica TEXT,
      numero_contrato_banca TEXT,
      actividad_giro TEXT,
      rfc TEXT,
      codigo_cliente_buc TEXT,
      nacionalidad TEXT,
      entidad_federativa TEXT,
      telefono TEXT,
      obligados_solidarios TEXT,
      representado_por_cliente TEXT,
      obligado_nacionalidad TEXT,
      obligado_rfc TEXT,
      obligado_regimen_matrimonial TEXT,
      obligado_representado_por TEXT,
      moneda TEXT,
      cuenta_cheques TEXT,
      monto_contrato_numero TEXT,
      monto_contrato_letra TEXT,
      condiciones_especiales TEXT,
      condiciones_operacion TEXT,
      plazo_documentos TEXT,
      dias_max_ampliacion TEXT,
      puntos_adicionales_ampliacion TEXT,
      dias_anticipacion_cargo TEXT,
      tipo_cargo TEXT,
      comision_hasta_30 TEXT,
      comision_31_60 TEXT,
      comision_61_90 TEXT,
      comision_mayor_91 TEXT,
      FOREIGN KEY (folio_id) REFERENCES folios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS archivos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folio_id INTEGER NOT NULL,
      nombre_original TEXT NOT NULL,
      nombre_archivo TEXT NOT NULL,
      tipo_mime TEXT,
      tamano INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (folio_id) REFERENCES folios(id) ON DELETE CASCADE
    );
  `);

  // Insert default users if they don't exist (passwords MUST be set via env vars)
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get();
  if (userCount.count === 0) {
    const consultaPass = process.env.DEFAULT_CONSULTA_PASSWORD;
    const capturaPass = process.env.DEFAULT_CAPTURA_PASSWORD;
    const adminPass = process.env.DEFAULT_ADMIN_PASSWORD;
    if (!consultaPass || !capturaPass || !adminPass) {
      console.warn('WARNING: Set DEFAULT_CONSULTA_PASSWORD, DEFAULT_CAPTURA_PASSWORD, DEFAULT_ADMIN_PASSWORD env vars to create default users.');
      return;
    }
    const insert = db.prepare('INSERT INTO users (username, password, role, full_name) VALUES (?, ?, ?, ?)');
    insert.run('consulta', consultaPass, 'consulta', 'Usuario Consulta');
    insert.run('captura', capturaPass, 'captura', 'Usuario Captura');
    insert.run('admin', adminPass, 'admin', 'Administrador');
  }
}

module.exports = { getDb };
