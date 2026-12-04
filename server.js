const express = require('express');
const crypto = require('crypto');
const cors = require('cors');
require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_LOGIN_KEY = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const REQUIRE_ADMIN_AUTH = process.env.REQUIRE_ADMIN_AUTH === 'true';

const missingEnv = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].filter((k) => !process.env[k]);
if (missingEnv.length) {
  console.error(`Missing .env values: ${missingEnv.join(', ')}`);
  process.exit(1);
}

const db = require('./King_Sentry-main/supabase');

const newAuthClient = () => createClient(SUPABASE_URL, SUPABASE_LOGIN_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const app = express();
app.use(cors());
app.use(express.json());

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    console.error(`[${req.method} ${req.path}]`, err);
    res.status(500).json({ error: (err && err.message) || String(err) });
  });

const one = (v) => (Array.isArray(v) ? v[0] : v);

function classifyDisease(name) {
  if (!name) return 'Unknown';
  const n = String(name).toLowerCase();
  if (n.includes('blight')) return 'Leaf Blight';
  if (n.includes('spot')) return 'Leaf Spot';
  if (n.includes('healthy')) return 'Healthy';
  return 'Unknown';
}

function toPercent(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  const pct = n <= 1 ? n * 100 : n;
  return Math.round(Math.min(Math.max(pct, 0), 100) * 10) / 10;
}

function shapeScan(row) {
  const diseaseName = (one(row.disease_dictionary) || {}).disease_name || null;
  return {
    id: row.id,
    source_local_id: row.source_local_id ?? null,
    scan_timestamp: row.scan_timestamp,
    confidence_score: row.confidence_score,
    confidence_pct: toPercent(row.confidence_score),
    disease_name: diseaseName,
    detected_class: classifyDisease(diseaseName),
    orchard_name: (one(row.orchards) || {}).orchard_name || null,
  };
}

async function requireAdmin(req, res, next) {
  if (!REQUIRE_ADMIN_AUTH) return next();
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Missing access token.' });

    const { data, error } = await db.auth.getUser(token);
    if (error || !data || !data.user) return res.status(401).json({ error: 'Invalid or expired token.' });

    const { data: profile, error: profileError } = await db
      .from('user_profiles')
      .select('role')
      .eq('id', data.user.id)
      .single();
    if (profileError || !profile || profile.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator accounts only.' });
    }
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function fetchAllScanRows(columns) {
  const pageSize = 1000;
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from('scan_results')
      .select(columns)
      .order('scan_timestamp', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

app.post('/api/login', wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const { data: authData, error: authError } = await newAuthClient().auth.signInWithPassword({ email, password });
  if (authError) return res.status(401).json({ error: authError.message });

  const { data: profileData, error: profileError } = await db
    .from('user_profiles')
    .select('role, username')
    .eq('id', authData.user.id)
    .single();
  if (profileError) return res.status(401).json({ error: profileError.message });

  if (profileData.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Administrator accounts only.' });
  }

  res.status(200).json({
    message: 'Login successful!',
    user: authData.user,
    profile: profileData,
    access_token: authData.session ? authData.session.access_token : null,
  });
}));

app.get('/api/me', wrap(async (req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Missing access token.' });

  const { data, error } = await db.auth.getUser(token);
  if (error || !data || !data.user) return res.status(401).json({ error: 'Invalid or expired token.' });

  const { data: profile, error: profileError } = await db
    .from('user_profiles')
    .select('username, role, created_at')
    .eq('id', data.user.id)
    .single();
  if (profileError || !profile) return res.status(404).json({ error: 'Profile not found.' });

  res.status(200).json({
    id: data.user.id,
    email: data.user.email,
    username: profile.username,
    role: profile.role,
    created_at: profile.created_at,
  });
}));

const RESET_REDIRECT_URL = process.env.RESET_REDIRECT_URL || 'http://127.0.0.1:5500/King_Sentry-main/reset-password.html';

app.post('/api/forgot-password', wrap(async (req, res) => {
  const email = String((req.body || {}).email || '').trim();
  if (!email) return res.status(400).json({ error: 'Email is required.' });

  const { error } = await newAuthClient().auth.resetPasswordForEmail(email, { redirectTo: RESET_REDIRECT_URL });
  if (error) {
    console.error('[forgot-password]', error.message);
    if (/rate limit/i.test(error.message)) {
      return res.status(429).json({ error: 'Too many reset requests. Please wait a few minutes and try again.' });
    }
  }
  res.status(200).json({ message: 'If that email is registered, a reset link has been sent.' });
}));

app.post('/api/reset-password', wrap(async (req, res) => {
  const { access_token, password } = req.body || {};
  if (!access_token || !password) return res.status(400).json({ error: 'Token and new password are required.' });
  if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });

  const { data, error } = await db.auth.getUser(access_token);
  if (error || !data || !data.user) return res.status(401).json({ error: 'Reset link is invalid or has expired. Please request a new one.' });

  const { data: profile } = await db.from('user_profiles').select('role').eq('id', data.user.id).single();
  if (!profile || profile.role !== 'admin') return res.status(403).json({ error: 'Administrator accounts only.' });

  const { error: updateError } = await db.auth.admin.updateUserById(data.user.id, { password });
  if (updateError) throw updateError;
  res.status(200).json({ message: 'Password updated. You can now sign in.' });
}));

app.get('/api/diseases', requireAdmin, wrap(async (req, res) => {
  const { data, error } = await db.from('disease_dictionary').select('*').order('disease_name', { ascending: true });
  if (error) throw error;
  res.status(200).json(data.map((d) => ({ ...d, detected_class: classifyDisease(d.disease_name) })));
}));

app.post('/api/diseases', requireAdmin, wrap(async (req, res) => {
  const { disease_name, description, risk_id } = req.body || {};
  if (!disease_name) return res.status(400).json({ error: 'disease_name is required.' });

  const { data, error } = await db
    .from('disease_dictionary')
    .insert([{ disease_name, description, risk_id }])
    .select();
  if (error) throw error;
  res.status(201).json({ message: 'Successfully added new disease!', data });
}));

const DISEASE_TEXT_FIELDS = ['description', 'symptoms', 'possible_causes', 'prevention_tips', 'reference_name', 'reference_url'];

app.patch('/api/diseases/:id', requireAdmin, wrap(async (req, res) => {
  const body = req.body || {};
  const updates = {};
  for (const field of DISEASE_TEXT_FIELDS) {
    if (body[field] !== undefined) updates[field] = body[field] == null ? '' : String(body[field]).trim();
  }
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'Nothing to update.' });
  if (updates.reference_url && !/^https?:\/\//i.test(updates.reference_url)) {
    return res.status(400).json({ error: 'reference_url must start with http:// or https://.' });
  }

  const { data: current, error: readError } = await db
    .from('disease_dictionary').select('content_version').eq('id', req.params.id).maybeSingle();
  if (readError) throw readError;
  if (!current) return res.status(404).json({ error: 'Disease not found.' });

  updates.content_version = (current.content_version || 1) + 1;   

  const { data, error } = await db
    .from('disease_dictionary').update(updates).eq('id', req.params.id).select('*').single();
  if (error) throw error;
  res.status(200).json({ message: 'Disease information updated.', data: { ...data, detected_class: classifyDisease(data.disease_name) } });
}));

const SCAN_COLUMNS_BASE = 'id, source_local_id, confidence_score, scan_timestamp, disease_dictionary ( disease_name )';
const SCAN_COLUMNS_WITH_ORCHARD = `${SCAN_COLUMNS_BASE}, orchards ( orchard_name )`;

app.get('/api/dashboard/scans', requireAdmin, wrap(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 1000);

  const run = (columns) => db
    .from('scan_results')
    .select(columns)
    .order('scan_timestamp', { ascending: false })
    .order('id', { ascending: true })
    .limit(limit);

  let { data, error } = await run(SCAN_COLUMNS_WITH_ORCHARD);
  if (error) {
    console.warn('Orchard embed failed, retrying without it:', error.message);
    ({ data, error } = await run(SCAN_COLUMNS_BASE));
  }
  if (error) throw error;

  res.status(200).json(data.map(shapeScan));
}));

app.get('/api/dashboard/kpis', requireAdmin, wrap(async (req, res) => {
  const rows = await fetchAllScanRows('id, disease_dictionary ( disease_name )');

  const counts = { healthy: 0, leafSpot: 0, leafBlight: 0, unknown: 0 };
  for (const row of rows) {
    const cls = classifyDisease((one(row.disease_dictionary) || {}).disease_name);
    if (cls === 'Healthy') counts.healthy++;
    else if (cls === 'Leaf Spot') counts.leafSpot++;
    else if (cls === 'Leaf Blight') counts.leafBlight++;
    else counts.unknown++;
  }

  res.status(200).json({ total: rows.length, ...counts });
}));

app.get('/api/reports/scans', requireAdmin, wrap(async (req, res) => {
  let rows;
  try {
    rows = await fetchAllScanRows(SCAN_COLUMNS_WITH_ORCHARD);
  } catch (err) {
    console.warn('Reports: orchard embed failed, retrying without it:', err.message);
    rows = await fetchAllScanRows(SCAN_COLUMNS_BASE);
  }

  res.status(200).json(rows.map((row) => {
    const scan = shapeScan(row);
    return { ...scan, risk_level: RISK_BY_CLASS[scan.detected_class] || 'Low' };
  }));
}));

async function fetchAllRows(table, columns, orderBy = 'id') {
  const pageSize = 1000;
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from(table)
      .select(columns)
      .order(orderBy, { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

async function fetchAllAuthUsers() {
  const perPage = 1000;
  const users = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < perPage) break;
  }
  return users;
}

function userStatus(authUser) {
  if (!authUser) return 'Unknown';
  if (authUser.banned_until && new Date(authUser.banned_until) > new Date()) return 'Suspended';
  if (!authUser.email_confirmed_at) return 'Pending';
  return 'Active';
}

app.get('/api/users', requireAdmin, wrap(async (req, res) => {
  const [profiles, authUsers, orchards, scans] = await Promise.all([
    fetchAllRows('user_profiles', '*'),
    fetchAllAuthUsers(),
    fetchAllRows('orchards', 'id, owner_id, orchard_name').catch((e) => {
      console.warn('Could not load orchards:', e.message);
      return [];
    }),
    fetchAllRows('scan_results', 'id, owner_id, scan_timestamp').catch((e) => {
      console.warn('Could not load scan counts:', e.message);
      return [];
    }),
  ]);

  const authById = new Map(authUsers.map((u) => [u.id, u]));

  const orchardsByOwner = new Map();
  for (const o of orchards) {
    if (!o.owner_id || !o.orchard_name) continue;
    if (!orchardsByOwner.has(o.owner_id)) orchardsByOwner.set(o.owner_id, []);
    orchardsByOwner.get(o.owner_id).push(o.orchard_name);
  }

  const scanCountByOwner = new Map();
  const latestScanByOwner = new Map();
  for (const s of scans) {
    scanCountByOwner.set(s.owner_id, (scanCountByOwner.get(s.owner_id) || 0) + 1);
    const prev = latestScanByOwner.get(s.owner_id);
    if (s.scan_timestamp && (!prev || s.scan_timestamp > prev)) latestScanByOwner.set(s.owner_id, s.scan_timestamp);
  }

  const users = profiles
    .filter((p) => p.role !== 'admin')
    .map((p) => {
      const authUser = authById.get(p.id);
      const orchardNames = orchardsByOwner.get(p.id) || [];
      return {
        id: p.id,
        username: p.username || (authUser && authUser.email ? authUser.email.split('@')[0] : null),
        email: authUser ? authUser.email : null,
        role: p.role || 'farmer',
        status: userStatus(authUser),
        orchards: orchardNames,
        zone: orchardNames.length ? orchardNames.join(', ') : null,
        scans_count: scanCountByOwner.get(p.id) || 0,
        latest_scan_at: latestScanByOwner.get(p.id) || null,
        registered_at: (authUser && authUser.created_at) || p.created_at || null,
        last_sign_in_at: authUser ? authUser.last_sign_in_at : null,
      };
    })
    .sort((a, b) => String(b.registered_at || '').localeCompare(String(a.registered_at || '')));

  res.status(200).json(users);
}));

const RISK_BY_CLASS = { 'Healthy': 'Low', 'Leaf Spot': 'Moderate', 'Leaf Blight': 'High', 'Unknown': 'Low' };
const SCAN_IMAGE_BUCKET = 'scan-images';

app.get('/api/users/:id/scans', requireAdmin, wrap(async (req, res) => {
  const ownerId = req.params.id;
  const baseColumns = 'id, source_local_id, disease_id, confidence_score, image_uri_path, scan_timestamp, disease_dictionary ( disease_name )';

  const run = (columns) => db
    .from('scan_results')
    .select(columns)
    .eq('owner_id', ownerId)
    .order('scan_timestamp', { ascending: false })
    .order('id', { ascending: true })
    .limit(1000);

  let { data, error } = await run(`${baseColumns}, orchards ( orchard_name )`);
  if (error) {
    console.warn('Orchard embed failed, retrying without it:', error.message);
    ({ data, error } = await run(baseColumns));
  }
  if (error) throw error;

  const advisoryByDisease = new Map();
  const { data: treatments, error: treatmentError } = await db
    .from('treatment_recommendations')
    .select('disease_id, treatment_action')
    .eq('is_deleted', false);
  if (treatmentError) {
    console.warn('Could not load treatments:', treatmentError.message);
  } else {
    for (const t of treatments) {
      if (!advisoryByDisease.has(t.disease_id)) advisoryByDisease.set(t.disease_id, []);
      advisoryByDisease.get(t.disease_id).push(t.treatment_action);
    }
  }

  const urlByPath = new Map();
  const paths = [...new Set(data.map((r) => r.image_uri_path).filter(Boolean))];
  if (paths.length) {
    const { data: signed, error: signError } = await db.storage
      .from(SCAN_IMAGE_BUCKET)
      .createSignedUrls(paths, 3600);
    if (signError) {
      console.warn('Could not sign image URLs:', signError.message);
    } else {
      for (const item of signed) {
        if (item.signedUrl) urlByPath.set(item.path, item.signedUrl);
      }
    }
  }

  res.status(200).json(data.map((row) => {
    const diseaseName = (one(row.disease_dictionary) || {}).disease_name || null;
    const detectedClass = classifyDisease(diseaseName);
    const actions = advisoryByDisease.get(row.disease_id) || [];
    return {
      id: row.id,
      short_id: String(row.id).slice(0, 8),
      source_local_id: row.source_local_id ?? null,
      scan_timestamp: row.scan_timestamp,
      confidence_pct: toPercent(row.confidence_score),
      disease_name: diseaseName,
      detected_class: detectedClass,
      risk_level: RISK_BY_CLASS[detectedClass],
      orchard_name: (one(row.orchards) || {}).orchard_name || null,
      image_url: row.image_uri_path ? (urlByPath.get(row.image_uri_path) || null) : null,
      advisory: actions.slice(0, 3).join('\n\n'),
    };
  }));
}));

const TREATMENT_CLASSES = ['Healthy', 'Leaf Spot', 'Leaf Blight'];
const TREATMENT_COLUMNS =
  'id, source_local_id, treatment_action, expert_reference_name, article_source_url, updated_at, is_deleted, disease_dictionary ( disease_name )';

function shapeTreatment(row) {
  const diseaseName = (one(row.disease_dictionary) || {}).disease_name || null;
  return {
    id: row.id,
    source_local_id: row.source_local_id ?? null,
    treatment_action: row.treatment_action,
    expert_reference_name: row.expert_reference_name || '',
    article_source_url: row.article_source_url || '',
    updated_at: row.updated_at,
    disease_name: diseaseName,
    detected_class: classifyDisease(diseaseName),
  };
}

async function findDiseaseIdByClass(diseaseClass) {
  const { data, error } = await db.from('disease_dictionary').select('id, disease_name');
  if (error) throw error;
  const match = data.find((d) => classifyDisease(d.disease_name) === diseaseClass);
  return match ? match.id : null;
}

const cleanText = (v) => (v == null ? '' : String(v).trim());
const isHttpUrl = (v) => /^https?:\/\//i.test(v);

app.get('/api/treatments', requireAdmin, wrap(async (req, res) => {
  const { data, error } = await db
    .from('treatment_recommendations')
    .select(TREATMENT_COLUMNS)
    .eq('is_deleted', false)
    .order('updated_at', { ascending: false });
  if (error) throw error;
  res.status(200).json(data.map(shapeTreatment));
}));

app.post('/api/treatments', requireAdmin, wrap(async (req, res) => {
  const { disease_class, treatment_action, expert_reference_name, article_source_url } = req.body || {};

  if (!TREATMENT_CLASSES.includes(disease_class)) {
    return res.status(400).json({ error: 'disease_class must be Healthy, Leaf Spot or Leaf Blight.' });
  }
  const action = cleanText(treatment_action);
  if (!action) return res.status(400).json({ error: 'treatment_action is required.' });

  const url = cleanText(article_source_url);
  if (url && !isHttpUrl(url)) return res.status(400).json({ error: 'article_source_url must start with http:// or https://.' });

  const diseaseId = await findDiseaseIdByClass(disease_class);
  if (!diseaseId) {
    return res.status(400).json({ error: `No disease_dictionary row found for "${disease_class}". Sync the Android app first.` });
  }

  const { data, error } = await db
    .from('treatment_recommendations')
    .insert([{
      disease_id: diseaseId,
      treatment_action: action,
      expert_reference_name: cleanText(expert_reference_name),
      article_source_url: url,
    }])
    .select(TREATMENT_COLUMNS)
    .single();
  if (error) throw error;

  res.status(201).json({ message: 'Treatment added.', data: shapeTreatment(data) });
}));

app.patch('/api/treatments/:id', requireAdmin, wrap(async (req, res) => {
  const body = req.body || {};
  const updates = {};

  if (body.treatment_action !== undefined) {
    const action = cleanText(body.treatment_action);
    if (!action) return res.status(400).json({ error: 'treatment_action cannot be empty.' });
    updates.treatment_action = action;
  }
  if (body.expert_reference_name !== undefined) {
    updates.expert_reference_name = cleanText(body.expert_reference_name);
  }
  if (body.article_source_url !== undefined) {
    const url = cleanText(body.article_source_url);
    if (url && !isHttpUrl(url)) return res.status(400).json({ error: 'article_source_url must start with http:// or https://.' });
    updates.article_source_url = url;
  }
  if (body.disease_class !== undefined) {
    if (!TREATMENT_CLASSES.includes(body.disease_class)) {
      return res.status(400).json({ error: 'disease_class must be Healthy, Leaf Spot or Leaf Blight.' });
    }
    const diseaseId = await findDiseaseIdByClass(body.disease_class);
    if (!diseaseId) return res.status(400).json({ error: `No disease_dictionary row found for "${body.disease_class}".` });
    updates.disease_id = diseaseId;
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'Nothing to update.' });
  }

  const { data, error } = await db
    .from('treatment_recommendations')
    .update(updates)
    .eq('id', req.params.id)
    .eq('is_deleted', false)
    .select(TREATMENT_COLUMNS);
  if (error) throw error;
  if (!data || data.length === 0) return res.status(404).json({ error: 'Treatment not found.' });

  res.status(200).json({ message: 'Treatment updated.', data: shapeTreatment(data[0]) });
}));

app.delete('/api/treatments/:id', requireAdmin, wrap(async (req, res) => {
  const { data, error } = await db
    .from('treatment_recommendations')
    .update({ is_deleted: true })
    .eq('id', req.params.id)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) return res.status(404).json({ error: 'Treatment not found.' });
  res.status(200).json({ message: 'Treatment deleted.' });
}));

const RAW_UPLOAD = express.raw({ type: 'application/octet-stream', limit: '250mb' });
const MODEL_BUCKET = 'models';
const APK_BUCKET = 'app-releases';

const safeName = (name, fallback) => String(name || fallback).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || fallback;
const toInt = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
const toBool = (v) => v === true || v === 'true' || v === '1';

app.get('/api/releases/models', requireAdmin, wrap(async (req, res) => {
  const { data, error } = await db.from('model_releases').select('*').order('version_code', { ascending: false });
  if (error) throw error;
  res.status(200).json(data);
}));

app.post('/api/releases/models', requireAdmin, RAW_UPLOAD, wrap(async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return res.status(400).json({ error: 'No file received. Send the .tflite file as the request body.' });
  }
  const q = req.query;
  const fileName = safeName(q.file_name, 'model.tflite');
  if (!/\.tflite$/i.test(fileName)) return res.status(400).json({ error: 'Only .tflite files are accepted.' });
  const versionName = String(q.version_name || '').trim();
  if (!versionName) return res.status(400).json({ error: 'version_name is required.' });

  const { data: last, error: lastError } = await db
    .from('model_releases').select('version_code').order('version_code', { ascending: false }).limit(1);
  if (lastError) throw lastError;
  const versionCode = (last && last[0] ? last[0].version_code : 0) + 1;

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const filePath = `v${versionCode}/${fileName}`;

  const { error: uploadError } = await db.storage.from(MODEL_BUCKET)
    .upload(filePath, buf, { contentType: 'application/octet-stream', upsert: false });
  if (uploadError) throw uploadError;

  const labels = String(q.labels || '').split(',').map((l) => l.trim()).filter(Boolean);
  const { data, error } = await db.from('model_releases').insert([{
    version_code: versionCode,
    version_name: versionName,
    file_path: filePath,
    sha256,
    size_bytes: buf.length,
    input_size: toInt(q.input_size, 640),
    labels,
    min_app_version_code: toInt(q.min_app_version_code, 1),
    release_notes: String(q.release_notes || '').trim(),
    is_active: false,
  }]).select().single();
  if (error) {
    await db.storage.from(MODEL_BUCKET).remove([filePath]);
    throw error;
  }
  res.status(201).json({ message: 'Model uploaded. Activate it to roll it out.', data });
}));

app.post('/api/releases/models/:id/activate', requireAdmin, wrap(async (req, res) => {
  const { error } = await db.rpc('activate_model_release', { p_id: req.params.id });
  if (error) throw error;
  res.status(200).json({ message: 'Model activated.' });
}));

app.post('/api/releases/models/deactivate-all', requireAdmin, wrap(async (req, res) => {
  const { error } = await db.from('model_releases').update({ is_active: false }).eq('is_active', true);
  if (error) throw error;
  res.status(200).json({ message: 'All apps will use their bundled model.' });
}));

app.get('/api/releases/apps', requireAdmin, wrap(async (req, res) => {
  const { data, error } = await db.from('app_releases').select('*').order('version_code', { ascending: false });
  if (error) throw error;
  res.status(200).json(data);
}));

async function insertAppRelease(res, fields) {
  const versionName = String(fields.version_name || '').trim();
  const versionCode = toInt(fields.version_code, NaN);
  const apkUrl = String(fields.apk_url || '').trim();
  if (!versionName) return res.status(400).json({ error: 'version_name is required.' });
  if (!Number.isFinite(versionCode) || versionCode < 1) return res.status(400).json({ error: 'version_code must be a positive number (same as versionCode in build.gradle).' });
  if (!/^https?:\/\//i.test(apkUrl)) return res.status(400).json({ error: 'apk_url must start with http:// or https://.' });

  const { data, error } = await db.from('app_releases').insert([{
    version_code: versionCode,
    version_name: versionName,
    apk_url: apkUrl,
    release_notes: String(fields.release_notes || '').trim(),
    force_update: toBool(fields.force_update),
    min_supported_version_code: toInt(fields.min_supported_version_code, 1),
    is_active: toBool(fields.is_active),
  }]).select().single();
  if (error) throw error;
  return res.status(201).json({ message: 'App release saved.', data });
}

app.post('/api/releases/apps', requireAdmin, wrap(async (req, res) => insertAppRelease(res, req.body || {})));

app.post('/api/releases/apps/upload', requireAdmin, RAW_UPLOAD, wrap(async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length === 0) return res.status(400).json({ error: 'No file received.' });
  const q = req.query;
  const versionCode = toInt(q.version_code, NaN);
  if (!Number.isFinite(versionCode) || versionCode < 1) return res.status(400).json({ error: 'version_code is required.' });

  const filePath = `v${versionCode}/${safeName(q.file_name, 'kingsentry.apk')}`;
  const { error: uploadError } = await db.storage.from(APK_BUCKET)
    .upload(filePath, buf, { contentType: 'application/vnd.android.package-archive', upsert: false });
  if (uploadError) throw uploadError;

  const apkUrl = db.storage.from(APK_BUCKET).getPublicUrl(filePath).data.publicUrl;
  try {
    return await insertAppRelease(res, { ...q, apk_url: apkUrl });
  } catch (err) {
    await db.storage.from(APK_BUCKET).remove([filePath]);
    throw err;
  }
}));

app.patch('/api/releases/apps/:id', requireAdmin, wrap(async (req, res) => {
  const b = req.body || {};
  const updates = {};
  if (b.is_active !== undefined) updates.is_active = toBool(b.is_active);
  if (b.force_update !== undefined) updates.force_update = toBool(b.force_update);
  if (b.min_supported_version_code !== undefined) updates.min_supported_version_code = toInt(b.min_supported_version_code, 1);
  if (b.release_notes !== undefined) updates.release_notes = String(b.release_notes).trim();
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update.' });

  const { data, error } = await db.from('app_releases').update(updates).eq('id', req.params.id).select();
  if (error) throw error;
  if (!data || !data.length) return res.status(404).json({ error: 'Release not found.' });
  res.status(200).json({ message: 'Release updated.', data: data[0] });
}));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`King's Sentry Admin Server is running on http://localhost:${PORT}`);
  if (!REQUIRE_ADMIN_AUTH) {
    console.warn('WARNING: REQUIRE_ADMIN_AUTH is not "true" - /api routes are NOT protected.');
  }
});