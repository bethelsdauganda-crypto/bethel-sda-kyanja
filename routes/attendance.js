const express = require('express');
const router = express.Router();

const DEFAULT_FAMILIES = [
  'Shepherds',
  'Apostles',
  'Prophets',
  'Kings',
  'Disciples',
  'Children',
  'Visitors'
];

function normalizeClasses(body) {
  const raw = body['classes[]'] ?? body.classes ?? [];
  if (Array.isArray(raw)) return raw.map(v => String(v).trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',').map(v => String(v).trim()).filter(Boolean);
  }
  return [];
}

function isAjaxRequest(req) {
  return Boolean(
    req.xhr ||
    req.get('X-Requested-With') === 'XMLHttpRequest' ||
    (req.get('Accept') || '').includes('application/json')
  );
}

function requireAdminJsonAware(req, res, next) {
  if (req.session && req.session.user) return next();
  if (isAjaxRequest(req)) {
    return res.status(401).json({ ok: false, error: 'Session expired. Please log in again.' });
  }
  return res.redirect('/admin/login');
}

router.get('/admin/attendance', requireAdminJsonAware, async (req, res) => {
  const supabase = req.app.get('supabase') || global.supabase;
  let members = [];
  let history = [];
  let churchClasses = [];

  try {
    if (supabase) {
      const { data: mData, error: mErr } = await supabase
        .from('members')
        .select('*')
        .order('full_name', { ascending: true });
      if (mErr) throw mErr;
      members = Array.isArray(mData) ? mData : [];

      const { data: hData } = await supabase
        .from('attendance_records')
        .select('*')
        .order('sabbath_date', { ascending: false });
      history = Array.isArray(hData) ? hData : [];

      const { data: cData } = await supabase
        .from('church_classes')
        .select('id, name')
        .order('name', { ascending: true });
      if (Array.isArray(cData) && cData.length) churchClasses = cData;
    }
  } catch (err) {
    console.error('GET /admin/attendance error:', err);
  }

  const familyCounts = DEFAULT_FAMILIES.map(name => ({
    name,
    count: members.filter(m => String(m.family_name || '').toLowerCase() === name.toLowerCase()).length
  }));

  res.render('admin/attendance', {
    title: 'Sabbath Attendance | Deaconry Portal',
    members,
    totalMembers: members.length,
    familyCounts,
    churchClasses,
    history,
    saved: req.query.saved === '1',
    error: req.query.error === '1'
  });
});

// Portal-only member creation (always returns JSON for AJAX calls)
router.post('/admin/attendance/members', requireAdminJsonAware, async (req, res) => {
  const supabase = req.app.get('supabase') || global.supabase;
  const ajax = isAjaxRequest(req);

  try {
    if (!supabase) throw new Error('Database client is not configured.');

    const b = req.body || {};
    const fullName = String(b.full_name || '').trim();
    const phone = String(b.phone || '').trim();
    if (!fullName || !phone) {
      const msg = 'Full name and primary phone number are required.';
      return ajax
        ? res.status(400).json({ ok: false, error: msg })
        : res.redirect('/admin/attendance?error=1#panel-members');
    }

    const isVisitor = b.is_visitor === '1' || b.is_visitor === true || b.baptized === 'no';
    const isChild = b.is_child === '1' || b.is_child === true || b.age_group === 'Child';

    const payload = {
      full_name: fullName,
      family_name: String(b.family_name || (isVisitor ? 'Visitors' : '')).trim(),
      gender: String(b.gender || 'Male').trim(),
      age_group: isChild ? 'Child' : String(b.age_group || 'Adult').trim(),
      is_child: isChild,
      is_visitor: isVisitor,
      baptized: !isVisitor,
      phone,
      whatsapp: String(b.whatsapp || '').trim(),
      residence: String(b.residence || '').trim(),
      marital_status: String(b.marital_status || 'Single').trim(),
      married_group: String(b.married_group || '').trim(),
      classes: normalizeClasses(b),
      partner_id: b.partner_id || null,
      father_id: b.father_id || null,
      mother_id: b.mother_id || null,
      visitor_church: String(b.visitor_church || '').trim(),
      visitor_source: String(b.visitor_source || '').trim(),
      visitor_remarks: String(b.visitor_remarks || '').trim()
    };

    const { data, error } = await supabase
      .from('members')
      .insert([payload])
      .select()
      .single();

    if (error) throw error;

    if (ajax) {
      return res.json({
        ok: true,
        member: data,
        redirectTo: '/admin/attendance?saved=1#panel-members'
      });
    }
    return res.redirect('/admin/attendance?saved=1#panel-members');
  } catch (err) {
    console.error('POST /admin/attendance/members error:', err);
    if (ajax) {
      return res.status(500).json({ ok: false, error: err.message || 'Database insert failed.' });
    }
    return res.redirect('/admin/attendance?error=1#panel-members');
  }
});

// Edit-only leadership / card assignment (requires existing member_id)
router.post('/admin/leadership/assign', requireAdminJsonAware, async (req, res) => {
  const supabase = req.app.get('supabase') || global.supabase;
  const { member_id, role, card_title, card_bio, is_visible } = req.body || {};

  if (!member_id) {
    return res.status(400).send('Select an existing member from the Sabbath Attendance portal first.');
  }

  const { data: member, error: findErr } = await supabase
    .from('members')
    .select('id')
    .eq('id', member_id)
    .single();

  if (findErr || !member) {
    return res.status(404).send('Member not found. Register them in the Sabbath Attendance portal first.');
  }

  const { error } = await supabase
    .from('leadership_cards')
    .upsert([{
      member_id,
      role: String(role || 'Member').trim(),
      card_title: String(card_title || '').trim(),
      card_bio: String(card_bio || '').trim(),
      is_visible: is_visible === '1' || is_visible === true
    }], { onConflict: 'member_id' });

  if (error) return res.status(500).send(error.message);
  return res.redirect('/admin/dashboard?saved=1');
});

module.exports = router;