require('dotenv').config();

const path = require('path');
const express = require('express');
const session = require('express-session');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Trust reverse proxy (Render / Vercel / Nginx) in production
if (isProd) {
  app.set('trust proxy', 1);
}

// 1. View engine & static assets
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));

// 2. Body parsers (required for HTML forms and JSON/URL-encoded fetch calls)
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// 3. Session middleware
app.use(
  session({
    name: 'bethel.sid',
    secret: process.env.SESSION_SECRET || 'change-this-secret-in-env',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      maxAge: 1000 * 60 * 60 * 12 // 12 hours
    }
  })
);

// 4. Shared Supabase client for all routes
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.warn(
    'Warning: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY is missing.'
  );
}

const supabase = createClient(supabaseUrl || '', supabaseKey || '');
app.set('supabase', supabase);
global.supabase = supabase;

// Helper for class names array
function normalizeClassNames(input) {
  if (Array.isArray(input)) {
    return input.map((c) => String(c || '').trim()).filter(Boolean);
  }
  return String(input || '')
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
}

// 5. Special Programs & Class Sessions API routes (Supabase-synced)
app.post('/admin/programs', async (req, res) => {
  try {
    const { name, start_date, end_date, start_time, end_time, notes } = req.body || {};
    if (!name || !start_date || !end_date) {
      return res.status(400).json({
        ok: false,
        error: 'name, start_date, and end_date are required.'
      });
    }

    const { data, error } = await supabase
      .from('church_programs')
      .insert({
        name: String(name).trim(),
        start_date: String(start_date).trim(),
        end_date: String(end_date).trim(),
        start_time: start_time ? String(start_time).trim() : null,
        end_time: end_time ? String(end_time).trim() : null,
        notes: notes ? String(notes).trim() : null,
        is_active: true
      })
      .select()
      .single();

    if (error) throw error;
    return res.status(201).json({ ok: true, program: data });
  } catch (err) {
    console.error('POST /admin/programs error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Failed to save program.' });
  }
});

app.delete('/admin/programs/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ ok: false, error: 'Program ID is required.' });
    }

    const { error } = await supabase
      .from('church_programs')
      .update({ is_active: false })
      .eq('id', id);

    if (error) throw error;
    return res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /admin/programs/:id error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Failed to delete program.' });
  }
});

app.post('/admin/class-sessions', async (req, res) => {
  try {
    const { title, class_names, session_date, start_time, end_time, notes } = req.body || {};
    const normalizedClasses = normalizeClassNames(class_names);

    if (!title || !normalizedClasses.length || !session_date || !start_time || !end_time) {
      return res.status(400).json({
        ok: false,
        error: 'title, class_names, session_date, start_time, and end_time are required.'
      });
    }

    const { data, error } = await supabase
      .from('class_sessions')
      .insert({
        title: String(title).trim(),
        class_names: normalizedClasses,
        session_date: String(session_date).trim(),
        start_time: String(start_time).trim(),
        end_time: String(end_time).trim(),
        notes: notes ? String(notes).trim() : null,
        is_active: true
      })
      .select()
      .single();

    if (error) throw error;
    return res.status(201).json({ ok: true, session: data });
  } catch (err) {
    console.error('POST /admin/class-sessions error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Failed to save class session.' });
  }
});

app.delete('/admin/class-sessions/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ ok: false, error: 'Session ID is required.' });
    }

    const { error } = await supabase
      .from('class_sessions')
      .update({ is_active: false })
      .eq('id', id);

    if (error) throw error;
    return res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /admin/class-sessions/:id error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Failed to delete class session.' });
  }
});

// 6. Mount unified Sabbath Attendance routes BEFORE legacy/catch-all routes
const attendanceRouter = require('./routes/attendance');
app.use('/', attendanceRouter);

// 7. JSON-aware 404 handler (must stay at the VERY bottom)
app.use((req, res) => {
  const wantsJson =
    req.xhr ||
    req.get('X-Requested-With') === 'XMLHttpRequest' ||
    (req.get('Accept') || '').includes('application/json');

  if (wantsJson) {
    return res.status(404).json({
      ok: false,
      error: `Route not found: ${req.method} ${req.originalUrl}`
    });
  }

  return res.status(404).render('errors/404', {
    title: 'Page Not Found',
    url: req.originalUrl
  });
});

// 8. JSON-aware error handler
app.use((err, req, res, next) => {
  console.error('Unhandled Express error:', err);

  const wantsJson =
    req.xhr ||
    req.get('X-Requested-With') === 'XMLHttpRequest' ||
    (req.get('Accept') || '').includes('application/json');

  if (wantsJson) {
    return res.status(err.status || 500).json({
      ok: false,
      error: err.message || 'Internal server error'
    });
  }

  return res.status(err.status || 500).send(err.message || 'Internal server error');
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running at http://localhost:${PORT}`);
});