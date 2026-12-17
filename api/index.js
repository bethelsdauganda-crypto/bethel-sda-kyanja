require('dotenv').config();
const express = require('express');
const path = require('path');
const multer = require('multer');
const cookieSession = require('cookie-session');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.set('trust proxy', 1);

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 } // 5 MB max
});

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '../views'));
app.use(express.static(path.join(__dirname, '../public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(
  cookieSession({
    name: 'bethel_session',
    keys: [process.env.SESSION_SECRET || 'bethel-sda-kyanja-secret-2026'],
    maxAge: 24 * 60 * 60 * 1000,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production'
  })
);

function requireRole(allowedRoles) {
  return (req, res, next) => {
    if (req.session && req.session.role && allowedRoles.includes(req.session.role)) {
      return next();
    }
    return res.redirect('/admin/login');
  };
}

function extractDriveFolderId(url) {
  if (!url) return '';
  const match = url.match(/\/folders\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return match ? match[1] : url.trim();
}

async function getSiteGlobals() {
  const [{ data: settings }, { data: schedule }] = await Promise.all([
    supabase.from('church_settings').select('*').eq('id', 1).single(),
    supabase.from('fellowship_schedule').select('*').order('sort_order', { ascending: true })
  ]);

  return {
    settings: settings || {
      pastor_whatsapp: '256700000000',
      facebook_url: 'https://facebook.com',
      youtube_url: 'https://youtube.com',
      instagram_url: 'https://instagram.com',
      tiktok_url: 'https://tiktok.com'
    },
    schedule: schedule || [
      { id: 1, program_title: 'Tuesday Fellowship', schedule_day: 'Tuesday', time_slot: '18:30 – 20:30', sort_order: 1 },
      { id: 2, program_title: 'Friday Vespers', schedule_day: 'Friday', time_slot: '18:30 – 20:30', sort_order: 2 }
    ]
  };
}

async function uploadAvatarToSupabase(file) {
  if (!file) return null;
  const ext = path.extname(file.originalname || '.jpg') || '.jpg';
  const fileName = `leader-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;

  const { error } = await supabase.storage
    .from('avatars')
    .upload(fileName, file.buffer, {
      contentType: file.mimetype || 'image/jpeg',
      upsert: false
    });

  if (error) {
    console.error('Supabase upload error:', error.message);
    return null;
  }

  const { data } = supabase.storage.from('avatars').getPublicUrl(fileName);
  return data?.publicUrl || null;
}

// --- PUBLIC ROUTES ---

app.get('/', async (req, res) => {
  const [globals, { data: onDuty }, { data: flyers }, { data: featuredMedia }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('members').select('*').eq('is_deaconry', true).eq('on_duty_this_week', true),
    supabase.from('event_flyers').select('*').eq('is_active', true).order('event_date', { ascending: true }).limit(3),
    supabase.from('media_links').select('*').eq('featured', true).limit(1)
  ]);

  res.render('public/home', {
    title: 'Home | Bethel SDA Church Kyanja',
    ...globals,
    onDuty: onDuty || [],
    flyers: flyers || [],
    featuredMedia: featuredMedia?.[0] || null
  });
});

app.get('/about', async (req, res) => {
  const [globals, { data: elders }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('members').select('*').eq('is_elder', true).order('full_name')
  ]);

  res.render('public/about', {
    title: 'About Us & Elders | Bethel SDA Church Kyanja',
    ...globals,
    elders: elders || []
  });
});

app.get('/deaconry', async (req, res) => {
  const [globals, { data: allDeaconry }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('members').select('*').eq('is_deaconry', true).order('full_name')
  ]);

  const activeDuty = (allDeaconry || []).filter(m => m.on_duty_this_week);
  res.render('public/deaconry', {
    title: 'Deaconry Department | Bethel SDA Church Kyanja',
    ...globals,
    activeDuty,
    allDeaconry: allDeaconry || []
  });
});

app.get('/tithe', async (req, res) => {
  const globals = await getSiteGlobals();
  res.render('public/tithe', {
    title: 'Tithe & Offerings | Bethel SDA Church Kyanja',
    ...globals,
    submitted: req.query.submitted === '1',
    mtnMerchant: process.env.MTN_MERCHANT_CODE || 'YOUR_MTN_CODE',
    airtelMerchant: process.env.AIRTEL_MERCHANT_CODE || 'YOUR_AIRTEL_CODE'
  });
});

app.post('/tithe', async (req, res) => {
  const b = req.body;
  const num = (v) => Number(v) || 0;

  const { error } = await supabase.from('tithe_offerings').insert([{
    sabbath_date: b.sabbath_date || new Date().toISOString().split('T')[0],
    donor_name: b.donor_name || 'Anonymous',
    reg_no: b.reg_no || null,
    district: b.district || null,
    church_name: b.church_name || 'Bethel SDA Church Kyanja',
    donor_phone: b.donor_phone || null,
    donor_email: b.donor_email || null,
    family_name: b.family_name || null,
    tithe_amount: num(b.tithe_amount),
    camp_meeting_offering: num(b.camp_meeting_offering),
    thirteenth_sabbath: num(b.thirteenth_sabbath),
    prime_radio: num(b.prime_radio),
    hope_channel: num(b.hope_channel),
    kireka_hospital: num(b.kireka_hospital),
    sabbath_school: num(b.sabbath_school),
    thanksgiving: num(b.thanksgiving),
    divine_offering: num(b.divine_offering),
    local_church_building: num(b.local_church_building),
    lunch_offering: num(b.lunch_offering),
    social_welfare: num(b.social_welfare),
    camp_meeting_exp: num(b.camp_meeting_exp),
    evangelism: num(b.evangelism),
    other_custom_1_label: b.other_custom_1_label || null,
    other_custom_1_amount: num(b.other_custom_1_amount),
    other_custom_2_label: b.other_custom_2_label || null,
    other_custom_2_amount: num(b.other_custom_2_amount),
    other_custom_3_label: b.other_custom_3_label || null,
    other_custom_3_amount: num(b.other_custom_3_amount),
    payment_method: b.payment_method || 'MTN MoMo Merchant',
    transaction_ref: b.transaction_ref || null
  }]);

  if (error) {
    return res.status(500).send(`Failed to submit envelope: ${error.message}. <a href="/tithe">Back</a>`);
  }

  res.redirect('/tithe?submitted=1');
});

app.get('/media', async (req, res) => {
  const [globals, { data: flyers }, { data: media }, { data: galleries }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('event_flyers').select('*').eq('is_active', true).order('event_date', { ascending: true }),
    supabase.from('media_links').select('*').order('created_at', { ascending: false }),
    supabase.from('sabbath_galleries').select('*').order('sabbath_date', { ascending: false })
  ]);

  res.render('public/media', {
    title: 'Events, Sermons & Photos | Bethel SDA Church Kyanja',
    ...globals,
    flyers: flyers || [],
    media: media || [],
    galleries: galleries || []
  });
});

app.get('/register', async (req, res) => {
  const globals = await getSiteGlobals();
  res.render('public/register', {
    title: 'Member Registration | Bethel SDA Church Kyanja',
    ...globals,
    registered: req.query.registered === '1'
  });
});

app.post('/register', async (req, res) => {
  const { full_name, gender, phone, whatsapp, residence, baptized, bio } = req.body;
  const { error } = await supabase.from('members').insert([{
    full_name,
    gender: gender || 'Male',
    phone,
    whatsapp: whatsapp || phone,
    residence: residence || null,
    baptized: baptized === 'yes',
    bio: bio || null
  }]);

  if (error) {
    return res.status(500).send(`Failed to register member: ${error.message}. <a href="/register">Back</a>`);
  }

  res.redirect('/register?registered=1');
});

// --- ROLE-BASED LEADER PORTAL AUTH ---

app.get('/admin/login', async (req, res) => {
  const globals = await getSiteGlobals();
  res.render('admin/login', { title: 'Leader Portal Login', ...globals, error: null });
});

app.post('/admin/login', async (req, res) => {
  const role = req.body.portal_role;
  const entered = (req.body.passcode || '').trim();

  const passcodes = {
    admin: (process.env.ADMIN_PASSCODE || 'BethelAdmin2026').trim(),
    treasury: (process.env.TREASURY_PASSCODE || 'BethelTreasury2026').trim(),
    attendance: (process.env.ATTENDANCE_PASSCODE || 'BethelDeaconry2026').trim()
  };

  if (passcodes[role] && entered === passcodes[role]) {
    req.session.role = role;
    if (role === 'treasury') return res.redirect('/admin/treasury');
    if (role === 'attendance') return res.redirect('/admin/attendance');
    return res.redirect('/admin/dashboard');
  }

  const globals = await getSiteGlobals();
  res.render('admin/login', {
    title: 'Leader Portal Login',
    ...globals,
    error: 'Invalid passcode for the selected portal.'
  });
});

app.get('/admin/logout', (req, res) => {
  req.session = null;
  res.redirect('/');
});

// --- ADMIN / CLERK DASHBOARD (NO TITHE REPORT HERE) ---

app.get('/admin/dashboard', requireRole(['admin']), async (req, res) => {
  const [
    globals,
    { data: members },
    { data: departments },
    { data: assignments },
    { data: galleries }
  ] = await Promise.all([
    getSiteGlobals(),
    supabase.from('members').select('*').order('full_name'),
    supabase.from('departments').select('*').order('name'),
    supabase.from('member_departments').select('*, members(full_name), departments(name)'),
    supabase.from('sabbath_galleries').select('*').order('sabbath_date', { ascending: false })
  ]);

  res.render('admin/dashboard', {
    title: 'Admin Dashboard | Bethel SDA Kyanja',
    ...globals,
    members: members || [],
    departments: departments || [],
    assignments: assignments || [],
    tithes: [],
    galleries: galleries || []
  });
});

// --- TREASURY-ONLY REPORT ROUTE ---

app.get('/admin/treasury', requireRole(['treasury']), async (req, res) => {
  const [globals, { data: tithes, error }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('tithe_offerings').select('*').order('created_at', { ascending: false }).limit(200)
  ]);

  if (error) {
    return res.status(500).send(`Treasury DB Error: ${error.message}. <a href="/admin/logout">Logout</a>`);
  }

  res.render('admin/treasury', {
    title: 'Treasury Report | Bethel SDA Kyanja',
    ...globals,
    tithes: tithes || []
  });
});

// --- SETTINGS & SOCIAL MEDIA ---

app.post('/admin/settings/update', requireRole(['admin']), async (req, res) => {
  const { pastor_whatsapp, facebook_url, youtube_url, instagram_url, tiktok_url } = req.body;
  const cleanPhone = (pastor_whatsapp || '').replace(/[^0-9]/g, '');

  const { error } = await supabase.from('church_settings').upsert([{
    id: 1,
    pastor_whatsapp: cleanPhone || '256700000000',
    facebook_url: facebook_url || 'https://facebook.com',
    youtube_url: youtube_url || 'https://youtube.com',
    instagram_url: instagram_url || 'https://instagram.com',
    tiktok_url: tiktok_url || 'https://tiktok.com',
    updated_at: new Date().toISOString()
  }]);

  if (error) {
    return res.status(500).send(`Failed to save settings: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }

  res.redirect('/admin/dashboard');
});

// --- FELLOWSHIP SCHEDULE ---

app.post('/admin/schedule/add', requireRole(['admin']), async (req, res) => {
  const { program_title, schedule_day, time_slot, sort_order } = req.body;
  const { error } = await supabase.from('fellowship_schedule').insert([{
    program_title,
    schedule_day,
    time_slot,
    sort_order: Number(sort_order) || 10
  }]);

  if (error) {
    return res.status(500).send(`Failed to add program: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }

  res.redirect('/admin/dashboard');
});

app.post('/admin/schedule/update/:id', requireRole(['admin']), async (req, res) => {
  const { program_title, schedule_day, time_slot } = req.body;
  const { error } = await supabase.from('fellowship_schedule')
    .update({ program_title, schedule_day, time_slot })
    .eq('id', req.params.id);

  if (error) {
    return res.status(500).send(`Failed to update program: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }

  res.redirect('/admin/dashboard');
});

app.post('/admin/schedule/delete/:id', requireRole(['admin']), async (req, res) => {
  const { error } = await supabase.from('fellowship_schedule').delete().eq('id', req.params.id);
  if (error) {
    return res.status(500).send(`Failed to delete program: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard');
});

// --- MEMBERS, ELDERS & DEACONRY ---

app.post('/admin/members/add', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  try {
    const {
      full_name, gender, phone, residence, photo_url, bio,
      is_elder, elder_title, is_deaconry, deaconry_role
    } = req.body || {};

    if (!full_name || !full_name.trim()) {
      return res.status(400).send('Full Name is required. <a href="/admin/dashboard">Back</a>');
    }

    const uploadedUrl = await uploadAvatarToSupabase(req.file);
    const finalPhotoUrl = uploadedUrl || (photo_url && photo_url.trim()) || null;

    const { error } = await supabase.from('members').insert([{
      full_name: full_name.trim(),
      gender: gender || 'Male',
      phone: (phone || '').trim(),
      whatsapp: (phone || '').trim(),
      residence: residence ? residence.trim() : null,
      photo_url: finalPhotoUrl,
      bio: bio ? bio.trim() : null,
      is_elder: is_elder === 'on',
      elder_title: is_elder === 'on' ? ((elder_title || '').trim() || 'Elder') : null,
      is_deaconry: is_deaconry === 'on',
      deaconry_role: is_deaconry === 'on' ? ((deaconry_role || '').trim() || 'Deacon') : null
    }]);

    if (error) {
      return res.status(500).send(`Failed to save member: ${error.message}. <a href="/admin/dashboard">Back</a>`);
    }

    res.redirect('/admin/dashboard');
  } catch (err) {
    return res.status(500).send(`Server error while saving member: ${err.message}. <a href="/admin/dashboard">Back</a>`);
  }
});

app.post('/admin/members/update/:id', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  try {
    const { full_name, phone, elder_title, deaconry_role, bio, photo_url } = req.body || {};
    const uploadedUrl = await uploadAvatarToSupabase(req.file);

    const updates = {
      full_name,
      phone,
      whatsapp: phone,
      elder_title: elder_title || null,
      deaconry_role: deaconry_role || null,
      bio: bio || null
    };

    if (uploadedUrl) {
      updates.photo_url = uploadedUrl;
    } else if (photo_url && photo_url.trim()) {
      updates.photo_url = photo_url.trim();
    }

    const { error } = await supabase.from('members').update(updates).eq('id', req.params.id);
    if (error) {
      return res.status(500).send(`Failed to update member: ${error.message}. <a href="/admin/dashboard">Back</a>`);
    }

    res.redirect('/admin/dashboard');
  } catch (err) {
    return res.status(500).send(`Server error while updating member: ${err.message}. <a href="/admin/dashboard">Back</a>`);
  }
});

app.post('/admin/members/delete/:id', requireRole(['admin']), async (req, res) => {
  const { error } = await supabase.from('members').delete().eq('id', req.params.id);
  if (error) {
    return res.status(500).send(`Failed to delete member: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard');
});

app.post('/admin/deaconry/toggle-duty/:id', requireRole(['admin']), async (req, res) => {
  const current = req.body.current === 'true';
  const { error } = await supabase.from('members').update({ on_duty_this_week: !current }).eq('id', req.params.id);
  if (error) {
    return res.status(500).send(`Failed to update duty status: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard');
});

// --- DEPARTMENTS ---

app.post('/admin/departments/assign', requireRole(['admin']), async (req, res) => {
  const { member_id, department_id, role_in_dept } = req.body;
  const { error } = await supabase.from('member_departments').upsert([{ member_id, department_id, role_in_dept }]);
  if (error) {
    return res.status(500).send(`Failed to assign department: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard');
});

app.post('/admin/departments/remove/:id', requireRole(['admin']), async (req, res) => {
  const { error } = await supabase.from('member_departments').delete().eq('id', req.params.id);
  if (error) {
    return res.status(500).send(`Failed to remove assignment: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard');
});

// --- FLYERS, MEDIA & SABBATH GALLERIES ---

app.post('/admin/flyers/add', requireRole(['admin']), async (req, res) => {
  const { title, event_date, description, image_url } = req.body;
  const { error } = await supabase.from('event_flyers').insert([{
    title,
    event_date: event_date || null,
    description,
    image_url
  }]);
  if (error) {
    return res.status(500).send(`Failed to add flyer: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard');
});

app.post('/admin/media/add', requireRole(['admin']), async (req, res) => {
  const { title, category, youtube_url, embed_id, featured } = req.body;
  const { error } = await supabase.from('media_links').insert([{
    title,
    category,
    youtube_url,
    embed_id,
    featured: featured === 'on'
  }]);
  if (error) {
    return res.status(500).send(`Failed to add media: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard');
});

app.post('/admin/galleries/add', requireRole(['admin']), async (req, res) => {
  const { sabbath_date, title, drive_folder_url } = req.body;
  const drive_folder_id = extractDriveFolderId(drive_folder_url);

  if (drive_folder_id) {
    const { error } = await supabase.from('sabbath_galleries').insert([{
      sabbath_date,
      title,
      drive_folder_id,
      drive_folder_url
    }]);
    if (error) {
      return res.status(500).send(`Failed to add gallery: ${error.message}. <a href="/admin/dashboard">Back</a>`);
    }
  }
  res.redirect('/admin/dashboard');
});

app.post('/admin/galleries/delete/:id', requireRole(['admin']), async (req, res) => {
  const { error } = await supabase.from('sabbath_galleries').delete().eq('id', req.params.id);
  if (error) {
    return res.status(500).send(`Failed to delete gallery: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard');
});

// --- SABBATH ATTENDANCE PORTAL ---

app.get('/admin/attendance', requireRole(['attendance', 'admin']), async (req, res) => {
  try {
    const [globals, { data: history, error }] = await Promise.all([
      getSiteGlobals(),
      supabase.from('sabbath_attendance').select('*').order('sabbath_date', { ascending: false }).limit(12)
    ]);

    if (error) console.error('Attendance fetch error:', error.message);

    res.render('admin/attendance', {
      title: 'Sabbath Attendance | Deaconry Portal',
      ...globals,
      history: history || [],
      saved: req.query.saved === '1'
    });
  } catch (err) {
    return res.status(500).send(`Attendance page error: ${err.message}`);
  }
});

app.post('/admin/attendance', requireRole(['attendance', 'admin']), async (req, res) => {
  const {
    sabbath_date, sabbath_school_count, divine_service_adults,
    youth_count, children_count, visitors_count, recorded_by, notes
  } = req.body;

  const { error } = await supabase.from('sabbath_attendance').upsert([{
    sabbath_date,
    sabbath_school_count: Number(sabbath_school_count) || 0,
    divine_service_adults: Number(divine_service_adults) || 0,
    youth_count: Number(youth_count) || 0,
    children_count: Number(children_count) || 0,
    visitors_count: Number(visitors_count) || 0,
    recorded_by,
    notes
  }], { onConflict: 'sabbath_date' });

  if (error) {
    return res.status(500).send(`Failed to save attendance: ${error.message}. <a href="/admin/attendance">Back</a>`);
  }

  res.redirect('/admin/attendance?saved=1');
});

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Bethel SDA Kyanja running on http://localhost:${PORT}`));
}

module.exports = app;