require('dotenv').config();

const path = require('path');
const express = require('express');
const session = require('express-session');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// 1. View engine & static assets
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));

// 2. Body parsers (required for HTML forms and URL-encoded fetch calls)
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// 3. Session middleware (adjust cookie options for production HTTPS)
app.use(
  session({
    name: 'bethel.sid',
    secret: process.env.SESSION_SECRET || 'change-this-secret-in-env',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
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

// 5. Mount unified Sabbath Attendance routes BEFORE legacy/catch-all routes
const attendanceRouter = require('./routes/attendance');
app.use('/', attendanceRouter);

// Optional: mount your remaining admin/public routes AFTER attendanceRouter
// so they do not shadow /admin/attendance or /admin/attendance/members
// const adminRouter = require('./routes/admin');
// app.use('/', adminRouter);

// 6. JSON-aware 404 handler (must stay at the VERY bottom)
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

// 7. JSON-aware error handler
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

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});