const express = require('express');
const router = express.Router();

// Assumes `supabase` (Supabase JS client) and `requireAdmin` middleware are already defined/imported.
// If your existing GET /admin/attendance route lives in another file, merge the
// `programsRes` / `sessionsRes` queries into it instead of duplicating the route.

function normalizeClassNames(input) {
  if (Array.isArray(input)) {
    return input.map((c) => String(c || '').trim()).filter(Boolean);
  }
  return String(input || '')
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
}

// Hydrate Attendance portal with active programs and class sessions from Supabase
router.get('/admin/attendance', requireAdmin, async (req, res) => {
  try {
    const [programsRes, sessionsRes] = await Promise.all([
      supabase
        .from('church_programs')
        .select('*')
        .eq('is_active', true)
        .order('start_date', { ascending: false }),
      supabase
        .from('class_sessions')
        .select('*')
        .eq('is_active', true)
        .order('session_date', { ascending: false })
    ]);

    if (programsRes.error) throw programsRes.error;
    if (sessionsRes.error) throw sessionsRes.error;

    // Merge your existing members, history, checkins, totalMembers, familyCounts, churchClasses here
    return res.render('admin/attendance', {
      title: 'Sabbath Attendance | Deaconry Portal',
      saved: req.query.saved === '1',
      programs: programsRes.data || [],
      classSessions: sessionsRes.data || []
    });
  } catch (err) {
    console.error('GET /admin/attendance hydration error:', err);
    return res.status(500).render('admin/attendance', {
      title: 'Sabbath Attendance | Deaconry Portal',
      saved: false,
      programs: [],
      classSessions: []
    });
  }
});

// Create a special program (Week of Prayer, VBS, Family Life, etc.)
router.post('/admin/programs', requireAdmin, async (req, res) => {
  try {
    const { name, start_date, end_date, start_time, end_time, notes } = req.body || {};
    if (!name || !start_date || !end_date) {
      return res.status(400).json({
        ok: false,
        error: 'name, start_date, and end_date are required.'
      });
    }

    const payload = {
      name: String(name).trim(),
      start_date: String(start_date).trim(),
      end_date: String(end_date).trim(),
      start_time: start_time ? String(start_time).trim() : null,
      end_time: end_time ? String(end_time).trim() : null,
      notes: notes ? String(notes).trim() : null,
      is_active: true
    };

    const { data, error } = await supabase
      .from('church_programs')
      .insert(payload)
      .select()
      .single();

    if (error) throw error;
    return res.status(201).json({ ok: true, program: data });
  } catch (err) {
    console.error('POST /admin/programs error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to save program.' });
  }
});

// Soft-delete (deactivate) a special program by ID
router.delete('/admin/programs/:id', requireAdmin, async (req, res) => {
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
    return res.status(500).json({ ok: false, error: 'Failed to delete program.' });
  }
});

// Create a scheduled class session (single or combined classes)
router.post('/admin/class-sessions', requireAdmin, async (req, res) => {
  try {
    const { title, class_names, session_date, start_time, end_time, notes } = req.body || {};
    const normalizedClasses = normalizeClassNames(class_names);

    if (!title || !normalizedClasses.length || !session_date || !start_time || !end_time) {
      return res.status(400).json({
        ok: false,
        error: 'title, class_names, session_date, start_time, and end_time are required.'
      });
    }

    const payload = {
      title: String(title).trim(),
      class_names: normalizedClasses,
      session_date: String(session_date).trim(),
      start_time: String(start_time).trim(),
      end_time: String(end_time).trim(),
      notes: notes ? String(notes).trim() : null,
      is_active: true
    };

    const { data, error } = await supabase
      .from('class_sessions')
      .insert(payload)
      .select()
      .single();

    if (error) throw error;
    return res.status(201).json({ ok: true, session: data });
  } catch (err) {
    console.error('POST /admin/class-sessions error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to save class session.' });
  }
});

// Soft-delete (deactivate) a class session by ID
router.delete('/admin/class-sessions/:id', requireAdmin, async (req, res) => {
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
    return res.status(500).json({ ok: false, error: 'Failed to delete class session.' });
  }
});

module.exports = router;