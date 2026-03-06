const express = require('express');
const session = require('express-session');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

// Ensure upload directory exists
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// Multer config
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const uniqueName = `${Date.now()}-${uuidv4()}${path.extname(file.originalname)}`;
    cb(null, uniqueName);
  }
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

// Middleware
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(session({
  secret: process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 8 * 60 * 60 * 1000 }
}));

// Auth middleware
function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session.user) return res.redirect('/login');
    if (!roles.includes(req.session.user.role)) {
      return res.status(403).json({ error: 'No tiene permisos para esta acción' });
    }
    next();
  };
}

// Make user available in all templates
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  next();
});

// Generate unique folio
function generateFolio() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const random = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
  return `SF-${year}${month}${day}-${random}`;
}

// ==================== AUTH ROUTES ====================

app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', { error: null });
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE username = ? AND password = ?').get(username, password);
  if (!user) {
    return res.render('login', { error: 'Credenciales inválidas' });
  }
  req.session.user = { id: user.id, username: user.username, role: user.role, full_name: user.full_name };
  res.redirect('/');
});

app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

// ==================== PAGE ROUTES ====================

app.get('/', requireAuth, (req, res) => {
  res.render('dashboard');
});

app.get('/captura', requireAuth, (req, res) => {
  if (req.session.user.role === 'consulta') return res.redirect('/consulta');
  res.render('captura', { folio: null, data: null, mode: 'create' });
});

app.get('/consulta', requireAuth, (req, res) => {
  res.render('consulta');
});

app.get('/folio/:folio', requireAuth, (req, res) => {
  const db = getDb();
  const folioRecord = db.prepare('SELECT * FROM folios WHERE folio = ?').get(req.params.folio);
  if (!folioRecord) return res.status(404).render('error', { message: 'Folio no encontrado' });

  const caratula = db.prepare('SELECT * FROM caratula_negocios WHERE folio_id = ?').get(folioRecord.id) || {};
  const actaConstitutiva = db.prepare('SELECT * FROM acta_constitutiva WHERE folio_id = ?').get(folioRecord.id) || {};
  const actaPoderes = db.prepare('SELECT * FROM acta_poderes WHERE folio_id = ?').get(folioRecord.id) || {};
  const contratoTipo = db.prepare('SELECT * FROM contrato_tipo WHERE folio_id = ?').get(folioRecord.id) || {};
  const jur164 = db.prepare('SELECT * FROM jur164 WHERE folio_id = ?').get(folioRecord.id) || {};
  const jur875 = db.prepare('SELECT * FROM jur875 WHERE folio_id = ?').get(folioRecord.id) || {};
  const archivos = db.prepare('SELECT * FROM archivos WHERE folio_id = ? ORDER BY created_at DESC').all(folioRecord.id);

  const data = {
    folio: folioRecord,
    caratula,
    actaConstitutiva,
    actaPoderes,
    contratoTipo,
    jur164,
    jur875,
    archivos
  };

  const userRole = req.session.user.role;
  const mode = userRole === 'consulta' ? 'view' : 'edit';
  res.render('captura', { folio: folioRecord.folio, data, mode });
});

// ==================== API ROUTES ====================

// List folios with filters
app.get('/api/folios', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const { search, estado, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let where = '1=1';
    const params = [];

    if (search) {
      where += ' AND (f.folio LIKE ? OR c.razon_social LIKE ? OR c.buc LIKE ? OR f.comentarios LIKE ?)';
      const s = `%${search}%`;
      params.push(s, s, s, s);
    }
    if (estado) {
      where += ' AND f.estado = ?';
      params.push(estado);
    }

    const countSql = `SELECT COUNT(*) as total FROM folios f LEFT JOIN caratula_negocios c ON f.id = c.folio_id WHERE ${where}`;
    const total = db.prepare(countSql).get(...params).total;

    const sql = `
      SELECT f.folio, f.estado, f.comentarios, f.created_at, f.updated_at,
             c.razon_social, c.buc
      FROM folios f
      LEFT JOIN caratula_negocios c ON f.id = c.folio_id
      WHERE ${where}
      ORDER BY f.created_at DESC
      LIMIT ? OFFSET ?
    `;
    params.push(parseInt(limit), offset);
    const rows = db.prepare(sql).all(...params);

    res.json({ data: rows, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    console.error('Error listing folios:', err);
    res.status(500).json({ error: 'Error al consultar folios: ' + err.message });
  }
});

// Create new folio
app.post('/api/folios', requireRole('captura', 'admin'), (req, res) => {
  try {
    const db = getDb();
    let folio = generateFolio();

    // Ensure unique
    while (db.prepare('SELECT id FROM folios WHERE folio = ?').get(folio)) {
      folio = generateFolio();
    }

    const result = db.prepare('INSERT INTO folios (folio, estado, created_by) VALUES (?, ?, ?)').run(folio, 'Registrado', req.session.user.id);
    const folioId = result.lastInsertRowid;

    // Save all sections
    saveCaratula(db, folioId, req.body.caratula || {});
    saveActaConstitutiva(db, folioId, req.body.actaConstitutiva || {});
    saveActaPoderes(db, folioId, req.body.actaPoderes || {});
    saveContratoTipo(db, folioId, req.body.contratoTipo || {});

    if (req.body.contratoTipo && req.body.contratoTipo.tipo_contrato === 'JUR-164') {
      saveJur164(db, folioId, req.body.jur164 || {});
    } else if (req.body.contratoTipo && req.body.contratoTipo.tipo_contrato === 'JUR-875') {
      saveJur875(db, folioId, req.body.jur875 || {});
    }

    res.json({ success: true, folio, folioId });
  } catch (err) {
    console.error('Error creating folio:', err);
    res.status(500).json({ error: 'Error al crear folio: ' + err.message });
  }
});

// Update folio data
app.put('/api/folios/:folio', requireRole('captura', 'admin'), (req, res) => {
  try {
    const db = getDb();
    const folioRecord = db.prepare('SELECT * FROM folios WHERE folio = ?').get(req.params.folio);
    if (!folioRecord) return res.status(404).json({ error: 'Folio no encontrado' });

    const folioId = folioRecord.id;
    db.prepare('UPDATE folios SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(folioId);

    // Upsert all sections
    upsertCaratula(db, folioId, req.body.caratula || {});
    upsertActaConstitutiva(db, folioId, req.body.actaConstitutiva || {});
    upsertActaPoderes(db, folioId, req.body.actaPoderes || {});
    upsertContratoTipo(db, folioId, req.body.contratoTipo || {});

    // Clear and re-save contract-specific data
    db.prepare('DELETE FROM jur164 WHERE folio_id = ?').run(folioId);
    db.prepare('DELETE FROM jur875 WHERE folio_id = ?').run(folioId);

    if (req.body.contratoTipo && req.body.contratoTipo.tipo_contrato === 'JUR-164') {
      saveJur164(db, folioId, req.body.jur164 || {});
    } else if (req.body.contratoTipo && req.body.contratoTipo.tipo_contrato === 'JUR-875') {
      saveJur875(db, folioId, req.body.jur875 || {});
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Error updating folio:', err);
    res.status(500).json({ error: 'Error al actualizar folio: ' + err.message });
  }
});

// Update status
app.patch('/api/folios/:folio/estado', requireRole('admin'), (req, res) => {
  try {
    const db = getDb();
    const { estado, comentarios } = req.body;
    const validStates = ['Registrado', 'Rechazado', 'En Proceso', 'Pendiente de Información', 'Enviado a Contraloría', 'Rechazado por Contraloría', 'Aprobado por Contraloría'];
    if (!validStates.includes(estado)) {
      return res.status(400).json({ error: 'Estado inválido' });
    }
    const result = db.prepare('UPDATE folios SET estado = ?, comentarios = ?, updated_at = CURRENT_TIMESTAMP WHERE folio = ?').run(estado, comentarios || '', req.params.folio);
    if (result.changes === 0) return res.status(404).json({ error: 'Folio no encontrado' });
    res.json({ success: true });
  } catch (err) {
    console.error('Error updating estado:', err);
    res.status(500).json({ error: 'Error al actualizar estado: ' + err.message });
  }
});

// File upload
app.post('/api/folios/:folio/archivos', requireRole('captura', 'admin'), upload.array('files', 20), (req, res) => {
  try {
    const db = getDb();
    const folioRecord = db.prepare('SELECT * FROM folios WHERE folio = ?').get(req.params.folio);
    if (!folioRecord) return res.status(404).json({ error: 'Folio no encontrado' });

    const insertFile = db.prepare('INSERT INTO archivos (folio_id, nombre_original, nombre_archivo, tipo_mime, tamano) VALUES (?, ?, ?, ?, ?)');
    const files = [];
    for (const file of req.files) {
      insertFile.run(folioRecord.id, file.originalname, file.filename, file.mimetype, file.size);
      files.push({ nombre_original: file.originalname, nombre_archivo: file.filename, tipo_mime: file.mimetype, tamano: file.size });
    }
    res.json({ success: true, files });
  } catch (err) {
    console.error('Error uploading files:', err);
    res.status(500).json({ error: 'Error al subir archivos: ' + err.message });
  }
});

// Get files for a folio
app.get('/api/folios/:folio/archivos', requireAuth, (req, res) => {
  const db = getDb();
  const folioRecord = db.prepare('SELECT * FROM folios WHERE folio = ?').get(req.params.folio);
  if (!folioRecord) return res.status(404).json({ error: 'Folio no encontrado' });
  const archivos = db.prepare('SELECT * FROM archivos WHERE folio_id = ? ORDER BY created_at DESC').all(folioRecord.id);
  res.json({ data: archivos });
});

// Download file
app.get('/api/archivos/:id/download', requireAuth, (req, res) => {
  const db = getDb();
  const archivo = db.prepare('SELECT * FROM archivos WHERE id = ?').get(req.params.id);
  if (!archivo) return res.status(404).json({ error: 'Archivo no encontrado' });
  const filePath = path.join(UPLOAD_DIR, archivo.nombre_archivo);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Archivo no encontrado en disco' });
  res.download(filePath, archivo.nombre_original);
});

// Delete file
app.delete('/api/archivos/:id', requireRole('captura', 'admin'), (req, res) => {
  const db = getDb();
  const archivo = db.prepare('SELECT * FROM archivos WHERE id = ?').get(req.params.id);
  if (!archivo) return res.status(404).json({ error: 'Archivo no encontrado' });
  const filePath = path.join(UPLOAD_DIR, archivo.nombre_archivo);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  db.prepare('DELETE FROM archivos WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// ==================== HELPER FUNCTIONS ====================

function saveCaratula(db, folioId, d) {
  db.prepare(`INSERT INTO caratula_negocios (folio_id, region, nombre_director, nombre_ejecutivo, buc, sucursal, mnemo, codigo_empresa, tipo_producto, contrato_altair, razon_social, actividad_giro, rfc, campo_x, duracion_sociedad, contacto_empresa, telefonos, correo_contacto, tipo_contrato, producto, con_garantia, aforo_porcentaje, tramite_sig, numero_garantia, obligados_solidarios, fiador, personales_sociedades, monto_linea, margen, comisiones, vigencia_linea, plazo_disposicion, aforo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    folioId, d.region || '', d.nombre_director || '', d.nombre_ejecutivo || '', d.buc || '', d.sucursal || '',
    d.mnemo || '', d.codigo_empresa || '', d.tipo_producto || '', d.contrato_altair || '', d.razon_social || '',
    d.actividad_giro || '', d.rfc || '', d.campo_x || '', d.duracion_sociedad || '', d.contacto_empresa || '',
    d.telefonos || '', d.correo_contacto || '', d.tipo_contrato || '', d.producto || '', d.con_garantia || '',
    d.aforo_porcentaje || '', d.tramite_sig || '', d.numero_garantia || '', d.obligados_solidarios || '',
    d.fiador || '', d.personales_sociedades || '', d.monto_linea || '', d.margen || '', d.comisiones || '',
    d.vigencia_linea || '', d.plazo_disposicion || '', d.aforo || ''
  );
}

function upsertCaratula(db, folioId, d) {
  const existing = db.prepare('SELECT id FROM caratula_negocios WHERE folio_id = ?').get(folioId);
  if (existing) {
    db.prepare(`UPDATE caratula_negocios SET region=?, nombre_director=?, nombre_ejecutivo=?, buc=?, sucursal=?, mnemo=?, codigo_empresa=?, tipo_producto=?, contrato_altair=?, razon_social=?, actividad_giro=?, rfc=?, campo_x=?, duracion_sociedad=?, contacto_empresa=?, telefonos=?, correo_contacto=?, tipo_contrato=?, producto=?, con_garantia=?, aforo_porcentaje=?, tramite_sig=?, numero_garantia=?, obligados_solidarios=?, fiador=?, personales_sociedades=?, monto_linea=?, margen=?, comisiones=?, vigencia_linea=?, plazo_disposicion=?, aforo=? WHERE folio_id=?`).run(
      d.region || '', d.nombre_director || '', d.nombre_ejecutivo || '', d.buc || '', d.sucursal || '',
      d.mnemo || '', d.codigo_empresa || '', d.tipo_producto || '', d.contrato_altair || '', d.razon_social || '',
      d.actividad_giro || '', d.rfc || '', d.campo_x || '', d.duracion_sociedad || '', d.contacto_empresa || '',
      d.telefonos || '', d.correo_contacto || '', d.tipo_contrato || '', d.producto || '', d.con_garantia || '',
      d.aforo_porcentaje || '', d.tramite_sig || '', d.numero_garantia || '', d.obligados_solidarios || '',
      d.fiador || '', d.personales_sociedades || '', d.monto_linea || '', d.margen || '', d.comisiones || '',
      d.vigencia_linea || '', d.plazo_disposicion || '', d.aforo || '', folioId
    );
  } else {
    saveCaratula(db, folioId, d);
  }
}

function saveActaConstitutiva(db, folioId, d) {
  db.prepare('INSERT INTO acta_constitutiva (folio_id, numero, lugar_fecha_acta, nombre_notario, numero_notario, numero_registro_publico, lugar_fecha_registro) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    folioId, d.numero || '', d.lugar_fecha_acta || '', d.nombre_notario || '', d.numero_notario || '', d.numero_registro_publico || '', d.lugar_fecha_registro || ''
  );
}

function upsertActaConstitutiva(db, folioId, d) {
  const existing = db.prepare('SELECT id FROM acta_constitutiva WHERE folio_id = ?').get(folioId);
  if (existing) {
    db.prepare('UPDATE acta_constitutiva SET numero=?, lugar_fecha_acta=?, nombre_notario=?, numero_notario=?, numero_registro_publico=?, lugar_fecha_registro=? WHERE folio_id=?').run(
      d.numero || '', d.lugar_fecha_acta || '', d.nombre_notario || '', d.numero_notario || '', d.numero_registro_publico || '', d.lugar_fecha_registro || '', folioId
    );
  } else {
    saveActaConstitutiva(db, folioId, d);
  }
}

function saveActaPoderes(db, folioId, d) {
  db.prepare('INSERT INTO acta_poderes (folio_id, numero, lugar_fecha_acta, nombre_notario, numero_notario, numero_registro_publico, lugar_fecha_registro, tipo_poder, nombre_identificacion) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    folioId, d.numero || '', d.lugar_fecha_acta || '', d.nombre_notario || '', d.numero_notario || '', d.numero_registro_publico || '', d.lugar_fecha_registro || '', d.tipo_poder || '', d.nombre_identificacion || ''
  );
}

function upsertActaPoderes(db, folioId, d) {
  const existing = db.prepare('SELECT id FROM acta_poderes WHERE folio_id = ?').get(folioId);
  if (existing) {
    db.prepare('UPDATE acta_poderes SET numero=?, lugar_fecha_acta=?, nombre_notario=?, numero_notario=?, numero_registro_publico=?, lugar_fecha_registro=?, tipo_poder=?, nombre_identificacion=? WHERE folio_id=?').run(
      d.numero || '', d.lugar_fecha_acta || '', d.nombre_notario || '', d.numero_notario || '', d.numero_registro_publico || '', d.lugar_fecha_registro || '', d.tipo_poder || '', d.nombre_identificacion || '', folioId
    );
  } else {
    saveActaPoderes(db, folioId, d);
  }
}

function saveContratoTipo(db, folioId, d) {
  if (d.tipo_contrato) {
    db.prepare('INSERT INTO contrato_tipo (folio_id, tipo_contrato) VALUES (?, ?)').run(folioId, d.tipo_contrato);
  }
}

function upsertContratoTipo(db, folioId, d) {
  const existing = db.prepare('SELECT id FROM contrato_tipo WHERE folio_id = ?').get(folioId);
  if (existing) {
    db.prepare('UPDATE contrato_tipo SET tipo_contrato=? WHERE folio_id=?').run(d.tipo_contrato || null, folioId);
  } else {
    saveContratoTipo(db, folioId, d);
  }
}

function saveJur164(db, folioId, d) {
  db.prepare(`INSERT INTO jur164 (folio_id, fecha, apoderado_banco_1, apoderado_banco_2, razon_social, servicio_banca_electronica, numero_contrato_banca, actividad_giro, rfc_cliente, rfc_obligado, codigo_cliente_buc, nacionalidad, entidad_federativa, telefono, representado_por_cliente, fiadores_nacionalidad, fiadores_rfc, fiadores_regimen_matrimonial, fiadores_representado_por, moneda, cuenta_cheques, monto_contrato_numero, monto_contrato_letra, condiciones_especiales, condiciones_operacion, ampliacion_documentos, dias_max_ampliacion, puntos_adicionales_ampliacion, dias_anticipacion_cargo, tipo_cargo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    folioId, d.fecha || '', d.apoderado_banco_1 || '', d.apoderado_banco_2 || '', d.razon_social || '',
    d.servicio_banca_electronica || '', d.numero_contrato_banca || '', d.actividad_giro || '',
    d.rfc_cliente || '', d.rfc_obligado || '', d.codigo_cliente_buc || '', d.nacionalidad || '',
    d.entidad_federativa || '', d.telefono || '', d.representado_por_cliente || '',
    d.fiadores_nacionalidad || '', d.fiadores_rfc || '', d.fiadores_regimen_matrimonial || '',
    d.fiadores_representado_por || '', d.moneda || '', d.cuenta_cheques || '',
    d.monto_contrato_numero || '', d.monto_contrato_letra || '', d.condiciones_especiales || '',
    d.condiciones_operacion || '', d.ampliacion_documentos || '', d.dias_max_ampliacion || '',
    d.puntos_adicionales_ampliacion || '', d.dias_anticipacion_cargo || '', d.tipo_cargo || ''
  );
}

function saveJur875(db, folioId, d) {
  db.prepare(`INSERT INTO jur875 (folio_id, fecha, representante_banco_1, representante_banco_2, razon_social, servicio_banca_electronica, numero_contrato_banca, actividad_giro, rfc, codigo_cliente_buc, nacionalidad, entidad_federativa, telefono, obligados_solidarios, representado_por_cliente, obligado_nacionalidad, obligado_rfc, obligado_regimen_matrimonial, obligado_representado_por, moneda, cuenta_cheques, monto_contrato_numero, monto_contrato_letra, condiciones_especiales, condiciones_operacion, plazo_documentos, dias_max_ampliacion, puntos_adicionales_ampliacion, dias_anticipacion_cargo, tipo_cargo, comision_hasta_30, comision_31_60, comision_61_90, comision_mayor_91)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    folioId, d.fecha || '', d.representante_banco_1 || '', d.representante_banco_2 || '', d.razon_social || '',
    d.servicio_banca_electronica || '', d.numero_contrato_banca || '', d.actividad_giro || '',
    d.rfc || '', d.codigo_cliente_buc || '', d.nacionalidad || '', d.entidad_federativa || '',
    d.telefono || '', d.obligados_solidarios || '', d.representado_por_cliente || '',
    d.obligado_nacionalidad || '', d.obligado_rfc || '', d.obligado_regimen_matrimonial || '',
    d.obligado_representado_por || '', d.moneda || '', d.cuenta_cheques || '',
    d.monto_contrato_numero || '', d.monto_contrato_letra || '', d.condiciones_especiales || '',
    d.condiciones_operacion || '', d.plazo_documentos || '', d.dias_max_ampliacion || '',
    d.puntos_adicionales_ampliacion || '', d.dias_anticipacion_cargo || '', d.tipo_cargo || '',
    d.comision_hasta_30 || '', d.comision_31_60 || '', d.comision_61_90 || '', d.comision_mayor_91 || ''
  );
}

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (req.path.startsWith('/api/')) {
    res.status(500).json({ error: 'Error interno del servidor: ' + err.message });
  } else {
    res.status(500).render('error', { message: 'Error interno del servidor' });
  }
});

// Initialize DB on startup
getDb();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor Santander Factoraje corriendo en puerto ${PORT}`);
});
