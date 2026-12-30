require('dotenv').config();
const express = require('express');
const path = require('path');
const multer = require('multer');
const cookieSession = require('cookie-session');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.set('trust proxy', 1);

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !supabaseKey) {
  console.warn('Warning: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set.');
}

const supabase = createClient(supabaseUrl || '', supabaseKey || '');
app.set('supabase', supabase);
global.supabase = supabase;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

const resourceUpload = upload.fields([
  { name: 'image_files', maxCount: 10 },
  { name: 'resource_file', maxCount: 1 }
]);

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

function isAjaxRequest(req) {
  return Boolean(
    req.xhr ||
    req.get('X-Requested-With') === 'XMLHttpRequest' ||
    (req.get('Accept') || '').includes('application/json')
  );
}

function requireRole(allowedRoles) {
  return (req, res, next) => {
    if (req.session && req.session.role && allowedRoles.includes(req.session.role)) {
      return next();
    }
    if (isAjaxRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Session expired. Please log in again.' });
    }
    return res.redirect('/admin/login');
  };
}

function normalizeClasses(body) {
  const raw = body['classes[]'] ?? body.classes ?? [];
  if (Array.isArray(raw)) return raw.map(v => String(v).trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',').map(v => String(v).trim()).filter(Boolean);
  }
  return [];
}

function normalizeXUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return 'https://x.com';
  if (/^https?:\/\//i.test(raw)) return raw;
  const handle = raw.replace(/^@+/, '').replace(/^(x\.com|twitter\.com)\//i, '').trim();
  return handle ? `https://x.com/${handle}` : 'https://x.com';
}

function escapePostgrestOrValue(value) {
  return String(value || '').replace(/[,().]/g, ' ').trim();
}

function getUpcomingSabbathDate() {
  const now = new Date();
  const day = now.getDay();
  const daysUntilSat = (6 - day + 7) % 7;
  const sat = new Date(now);
  sat.setDate(now.getDate() + daysUntilSat);
  return sat.toISOString().split('T')[0];
}

function extractDriveFolderId(url) {
  if (!url) return '';
  const match = url.match(/\/folders\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return match ? match[1] : url.trim();
}

async function getSiteGlobals() {
  const [
    { data: settings },
    { data: schedule },
    { data: navMinistries }
  ] = await Promise.all([
    supabase.from('church_settings').select('*').eq('id', 1).single(),
    supabase.from('fellowship_schedule').select('*').order('sort_order', { ascending: true }),
    supabase.from('ministries').select('id, name').order('name', { ascending: true })
  ]);

  const mergedSettings = {
    pastor_whatsapp: '256700000000',
    facebook_url: 'https://facebook.com',
    youtube_url: 'https://youtube.com',
    instagram_url: 'https://instagram.com',
    tiktok_url: 'https://tiktok.com',
    x_url: 'https://x.com',
    logo_url: null,
    pastor_name: 'Pr. Mayambala Stanley',
    pastor_title: 'Senior Pastor, Bethel SDA Church Kyanja',
    pastor_photo_url: null,
    pastor_message: 'Welcome to Bethel Seventh-day Adventist Church Kyanja! We are a family of believers longing for the soon return of Jesus Christ. Come worship, grow, and serve with us every Sabbath.',
    mtn_merchant_code: process.env.MTN_MERCHANT_CODE || '54096340',
    airtel_merchant_code: process.env.AIRTEL_MERCHANT_CODE || 'Coming Soon',
    ...(settings || {})
  };
  mergedSettings.x_url = normalizeXUrl(mergedSettings.x_url);

  return {
    settings: mergedSettings,
    schedule: schedule || [],
    navMinistries: navMinistries || []
  };
}

async function uploadFileToBucket(file, bucket = 'avatars', prefix = 'file') {
  if (!file) return null;
  const ext = path.extname(file.originalname || '.bin') || '.bin';
  const safeName = `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;

  const { error } = await supabase.storage
    .from(bucket)
    .upload(safeName, file.buffer, {
      contentType: file.mimetype || 'application/octet-stream',
      upsert: false
    });

  if (error) {
    console.error(`Supabase upload error (${bucket}):`, error.message);
    return null;
  }

  const { data } = supabase.storage.from(bucket).getPublicUrl(safeName);
  return data?.publicUrl || null;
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

async function getDutyForThisSabbath(roleType) {
  const sabbathDate = getUpcomingSabbathDate();
  const { data: rosterRows } = await supabase
    .from('quarterly_duty_roster')
    .select('*, members(*)')
    .eq('role_type', roleType)
    .eq('sabbath_date', sabbathDate);

  const scheduled = (rosterRows || []).map(r => r.members).filter(Boolean);
  if (scheduled.length > 0) return { sabbathDate, members: scheduled };

  const flagCol = roleType === 'elder' ? 'is_elder' : 'is_deaconry';
  const { data: manual } = await supabase
    .from('members')
    .select('*')
    .eq(flagCol, true)
    .eq('on_duty_this_week', true)
    .order('full_name');

  return { sabbathDate, members: manual || [] };
}

// --- OPTIONAL PRIVATE LEADER PORTAL ENTRY (HIDDEN FROM PUBLIC NAV) ---
const privatePortalSlug = String(process.env.PORTAL_SECRET_PATH || '').replace(/^\/+|\/+$/g, '');
if (privatePortalSlug) {
  app.get(`/${privatePortalSlug}`, (req, res) => {
    req.session.portal_unlocked = true;
    return res.redirect('/admin/login');
  });
}

// --- PUBLIC ROUTES ---

app.get('/', async (req, res) => {
  const [globals, { data: slides }, dutyElders, dutyDeacons, { data: flyers }, { data: featuredList }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('hero_slides').select('*').order('sort_order', { ascending: true }),
    getDutyForThisSabbath('elder'),
    getDutyForThisSabbath('deaconry'),
    supabase.from('event_flyers').select('*').eq('is_active', true).order('event_date', { ascending: true }).limit(6),
    supabase.from('media_links').select('*').eq('featured', true).order('created_at', { ascending: false }).limit(6)
  ]);

  res.render('public/home', {
    title: 'Home | Bethel SDA Church Kyanja',
    ...globals,
    slides: slides || [],
    elderOnDuty: dutyElders.members,
    onDuty: dutyDeacons.members,
    flyers: flyers || [],
    featuredList: featuredList || []
  });
});

app.get('/about', async (req, res) => {
  const [globals, dutyElders, { data: elders }, { data: depts }] = await Promise.all([
    getSiteGlobals(),
    getDutyForThisSabbath('elder'),
    supabase.from('members').select('*').eq('is_elder', true).order('full_name'),
    supabase.from('departments').select('*, members:elder_in_charge_id(full_name)').order('name')
  ]);

  res.render('public/about', {
    title: 'Who We Are | Bethel SDA Church Kyanja',
    ...globals,
    sabbathDate: dutyElders.sabbathDate,
    elderOnDuty: dutyElders.members,
    elders: elders || [],
    departments: depts || []
  });
});

app.get('/discover', async (req, res) => {
  const [globals, dutyElders, { data: elders }, { data: depts }] = await Promise.all([
    getSiteGlobals(),
    getDutyForThisSabbath('elder'),
    supabase.from('members').select('*').eq('is_elder', true).order('full_name'),
    supabase.from('departments').select('*, members:elder_in_charge_id(full_name)').order('name')
  ]);

  res.render('public/discover', {
    title: 'Discover | Bethel SDA Church Kyanja',
    ...globals,
    sabbathDate: dutyElders.sabbathDate,
    elderOnDuty: dutyElders.members,
    elders: elders || [],
    departments: depts || []
  });
});

app.get('/elders', async (req, res) => {
  const [globals, dutyElders, { data: elders }, { data: depts }] = await Promise.all([
    getSiteGlobals(),
    getDutyForThisSabbath('elder'),
    supabase.from('members').select('*').eq('is_elder', true).order('full_name'),
    supabase.from('departments').select('*, members:elder_in_charge_id(full_name)').order('name')
  ]);

  res.render('public/elder', {
    title: 'Pastoral Team & Elders | Bethel SDA Church Kyanja',
    ...globals,
    sabbathDate: dutyElders.sabbathDate,
    elderOnDuty: dutyElders.members,
    elders: elders || [],
    departments: depts || []
  });
});

app.get('/departments', async (req, res) => {
  const [globals, { data: depts }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('departments').select('*, members:elder_in_charge_id(full_name)').order('name')
  ]);

  res.render('public/departments', {
    title: 'Departmental Heads | Bethel SDA Church Kyanja',
    ...globals,
    departments: depts || []
  });
});

app.get('/ministries', async (req, res) => {
  const [globals, { data: ministries }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('ministries').select('*').order('name', { ascending: true })
  ]);

  res.render('public/ministries', {
    title: 'Ministries | Bethel SDA Church Kyanja',
    ...globals,
    ministries: ministries || []
  });
});

app.get('/development', async (req, res) => {
  const [globals, { data: items }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('resources_dev').select('*').order('created_at', { ascending: false })
  ]);

  const allItems = items || [];
  const projects = allItems.filter(i =>
    String(i.category || '').toLowerCase().includes('dev') ||
    String(i.category || '').toLowerCase().includes('project') ||
    Boolean(i.target_amount)
  );

  res.render('public/development', {
    title: 'Development Projects | Bethel SDA Church Kyanja',
    ...globals,
    items: projects.length ? projects : allItems
  });
});

app.get('/resources', async (req, res) => {
  const [globals, { data: items }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('resources_dev').select('*').order('created_at', { ascending: false })
  ]);

  res.render('public/resources', {
    title: 'Development & Resources | Bethel SDA Church Kyanja',
    ...globals,
    items: items || []
  });
});

app.get('/events', async (req, res) => {
  const [globals, { data: flyers }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('event_flyers').select('*').eq('is_active', true).order('event_date', { ascending: true })
  ]);

  res.render('public/events', {
    title: 'Upcoming Events | Bethel SDA Church Kyanja',
    ...globals,
    flyers: flyers || []
  });
});

app.get('/register', async (req, res) => {
  const [globals, { data: families }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('church_families').select('name').order('name', { ascending: true })
  ]);

  const errorMap = {
    missing: 'Full name and primary phone number are required.',
    duplicate: 'A member or visitor with this name or phone number already exists.',
    failed: 'Could not save registration right now. Please try again.'
  };

  res.render('public/register', {
    title: 'Membership Registration | Bethel SDA Church Kyanja',
    ...globals,
    families: families || [],
    registered: req.query.registered === '1',
    error: errorMap[req.query.error] || null
  });
});

app.post('/register', async (req, res) => {
  const b = req.body || {};
  const fullName = String(b.full_name || '').trim();
  const phone = String(b.phone || '').trim();
  if (!fullName || !phone) {
    return res.redirect('/register?error=missing');
  }

  const safeName = escapePostgrestOrValue(fullName);
  const safePhone = escapePostgrestOrValue(phone);
  const { data: existingDup, error: dupErr } = await supabase
    .from('members')
    .select('id')
    .or(`full_name.ilike.${safeName},phone.eq.${safePhone}`)
    .limit(1);

  if (!dupErr && Array.isArray(existingDup) && existingDup.length > 0) {
    return res.redirect('/register?error=duplicate');
  }

  const isVisitor = b.baptized === 'no';
  const isChild = b.age_group === 'Child';

  const { error } = await supabase.from('members').insert([{
    full_name: fullName,
    phone,
    whatsapp: String(b.whatsapp || phone).trim() || null,
    gender: String(b.gender || 'Male').trim(),
    age_group: isChild ? 'Child' : String(b.age_group || 'Adult').trim(),
    is_child: isChild,
    is_visitor: isVisitor,
    baptized: !isVisitor,
    family_name: String(b.family_name || (isVisitor ? 'Visitors' : '')).trim() || null,
    marital_status: String(b.marital_status || 'Single').trim(),
    residence: String(b.residence || '').trim() || null,
    visitor_remarks: String(b.visitor_remarks || '').trim() || null
  }]);

  if (error) {
    console.error('POST /register error:', error.message);
    return res.redirect('/register?error=failed');
  }

  return res.redirect('/register?registered=1');
});

app.get('/contact', async (req, res) => {
  const globals = await getSiteGlobals();
  res.render('public/contact', {
    title: 'Contact Us | Bethel SDA Church Kyanja',
    ...globals,
    sent: req.query.sent === '1'
  });
});

app.post('/contact', async (req, res) => {
  const { full_name, email, phone, subject, message } = req.body || {};
  const { error } = await supabase.from('contact_messages').insert([{
    full_name: (full_name || '').trim(),
    email: (email || '').trim() || null,
    phone: (phone || '').trim() || null,
    subject: (subject || '').trim() || null,
    message: (message || '').trim()
  }]);
  if (error) return res.status(500).send(`Failed to send message: ${error.message}. <a href="/contact">Back</a>`);
  res.redirect('/contact?sent=1');
});

app.get('/deaconry', async (req, res) => {
  const [globals, dutyDeacons, { data: allDeaconry }] = await Promise.all([
    getSiteGlobals(),
    getDutyForThisSabbath('deaconry'),
    supabase.from('members').select('*').eq('is_deaconry', true).order('full_name')
  ]);

  res.render('public/deaconry', {
    title: 'Deaconry Department | Bethel SDA Church Kyanja',
    ...globals,
    sabbathDate: dutyDeacons.sabbathDate,
    activeDuty: dutyDeacons.members,
    allDeaconry: allDeaconry || []
  });
});

app.get('/tithe', async (req, res) => {
  const globals = await getSiteGlobals();
  res.render('public/tithe', {
    title: 'Tithe & Offerings | Bethel SDA Church Kyanja',
    ...globals,
    submitted: req.query.submitted === '1',
    mtnMerchant: globals.settings.mtn_merchant_code || process.env.MTN_MERCHANT_CODE || '54096340',
    airtelMerchant: globals.settings.airtel_merchant_code || process.env.AIRTEL_MERCHANT_CODE || 'Coming Soon'
  });
});

app.post('/tithe', async (req, res) => {
  const b = req.body || {};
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
    transaction_ref: b.transaction_ref || null,
    sms_raw: b.sms_raw || null
  }]);

  if (error) return res.status(500).send(`Failed to submit envelope: ${error.message}. <a href="/tithe">Back</a>`);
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

// --- AUTH ---

app.get('/admin/login', async (req, res) => {
  const globals = await getSiteGlobals();
  res.render('admin/login', { title: 'Leader Portal Login', ...globals, error: null });
});

app.post('/admin/login', async (req, res) => {
  const role = req.body?.portal_role;
  const entered = (req.body?.passcode || '').trim();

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
  res.render('admin/login', { title: 'Leader Portal Login', ...globals, error: 'Invalid passcode for selected portal.' });
});

app.get('/admin/logout', (req, res) => {
  req.session = null;
  res.redirect('/');
});

// --- ADMIN DASHBOARD ---

app.get('/admin/dashboard', requireRole(['admin']), async (req, res) => {
  const [
    globals,
    { data: slides },
    { data: members },
    { data: departments },
    { data: families },
    { data: assignments },
    { data: roster },
    { data: galleries },
    { data: ministries },
    { data: resources },
    { data: flyers },
    { data: media },
    { data: messages }
  ] = await Promise.all([
    getSiteGlobals(),
    supabase.from('hero_slides').select('*').order('sort_order', { ascending: true }),
    supabase.from('members').select('*').order('full_name'),
    supabase.from('departments').select('*, members:elder_in_charge_id(full_name)').order('name'),
    supabase.from('church_families').select('*').order('name'),
    supabase.from('member_departments').select('*, members(full_name), departments(name)'),
    supabase.from('quarterly_duty_roster').select('*, members(full_name)').order('sabbath_date', { ascending: true }),
    supabase.from('sabbath_galleries').select('*').order('sabbath_date', { ascending: false }),
    supabase.from('ministries').select('*').order('name', { ascending: true }),
    supabase.from('resources_dev').select('*').order('created_at', { ascending: false }),
    supabase.from('event_flyers').select('*').order('event_date', { ascending: true }),
    supabase.from('media_links').select('*').order('created_at', { ascending: false }),
    supabase.from('contact_messages').select('*').order('created_at', { ascending: false }).limit(100)
  ]);

  res.render('admin/dashboard', {
    title: 'Admin Dashboard | Bethel SDA Kyanja',
    ...globals,
    slides: slides || [],
    members: members || [],
    departments: departments || [],
    families: families || [],
    assignments: assignments || [],
    roster: roster || [],
    galleries: galleries || [],
    ministries: ministries || [],
    resources: resources || [],
    flyers: flyers || [],
    media: media || [],
    messages: messages || [],
    saved: req.query.saved === '1'
  });
});

app.post('/admin/leaders/assign', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  const b = req.body || {};
  if (!b.member_id) return res.redirect('/admin/dashboard');

  const updates = {
    phone: (b.phone || '').trim() || null,
    email: (b.email || '').trim() || null,
    bio: (b.bio || '').trim() || null,
    show_phone: b.show_phone === 'on',
    show_whatsapp: b.show_whatsapp === 'on',
    show_email: b.show_email === 'on'
  };

  if (b.leader_role === 'elder') {
    updates.is_elder = true;
    updates.elder_title = (b.title || 'Elder').trim();
  } else {
    updates.is_deaconry = true;
    updates.deaconry_role = (b.title || 'Deacon').trim();
  }

  const uploadedPhoto = await uploadAvatarToSupabase(req.file);
  if (uploadedPhoto) updates.photo_url = uploadedPhoto;

  const { error } = await supabase.from('members').update(updates).eq('id', b.member_id);
  if (error) return res.status(500).send(`Failed to assign leader: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/leaders/update/:id', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  const { full_name, title, phone, email, bio } = req.body || {};
  const { data: existing } = await supabase.from('members').select('is_elder').eq('id', req.params.id).single();

  const payload = {
    full_name: (full_name || '').trim(),
    phone: (phone || '').trim() || null,
    email: (email || '').trim() || null,
    bio: (bio || '').trim() || null
  };
  if (existing?.is_elder) payload.elder_title = (title || 'Elder').trim();
  else payload.deaconry_role = (title || 'Deacon').trim();

  const photoUrl = await uploadAvatarToSupabase(req.file);
  if (photoUrl) payload.photo_url = photoUrl;

  const { error } = await supabase.from('members').update(payload).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update leader: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/leadership/assign', requireRole(['admin']), async (req, res) => {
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
      is_visible: is_visible === '1' || is_visible === true || is_visible === 'on'
    }], { onConflict: 'member_id' });

  if (error) return res.status(500).send(error.message);
  return res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/brand/update', requireRole(['admin']), upload.fields([
  { name: 'logo_file', maxCount: 1 },
  { name: 'pastor_photo_file', maxCount: 1 }
]), async (req, res) => {
  const body = req.body || {};
  const updates = {
    id: 1,
    pastor_name: body.pastor_name,
    pastor_title: body.pastor_title,
    pastor_message: body.pastor_message,
    updated_at: new Date().toISOString()
  };

  if (req.files?.logo_file?.[0]) {
    const logoUrl = await uploadAvatarToSupabase(req.files.logo_file[0]);
    if (logoUrl) updates.logo_url = logoUrl;
  }
  if (req.files?.pastor_photo_file?.[0]) {
    const pastorUrl = await uploadAvatarToSupabase(req.files.pastor_photo_file[0]);
    if (pastorUrl) updates.pastor_photo_url = pastorUrl;
  }

  const { error } = await supabase.from('church_settings').upsert([updates]);
  if (error) return res.status(500).send(`Failed to update branding: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/slides/add', requireRole(['admin']), upload.single('slide_file'), async (req, res) => {
  const body = req.body || {};
  const uploadedUrl = await uploadAvatarToSupabase(req.file);
  const finalUrl = uploadedUrl || (body.image_url && body.image_url.trim());

  if (!finalUrl) return res.status(400).send('Please upload an image or provide an image URL. <a href="/admin/dashboard">Back</a>');
  const { error } = await supabase.from('hero_slides').insert([{
    image_url: finalUrl,
    headline: body.headline || 'Welcome Home to Bethel SDA Church Kyanja',
    subtitle: body.subtitle || '',
    cta_text: body.cta_text || 'Plan a Visit',
    cta_link: body.cta_link || '/register'
  }]);

  if (error) return res.status(500).send(`Failed to add slide: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/slides/update/:id', requireRole(['admin']), upload.single('slide_file'), async (req, res) => {
  const { headline, subtitle, cta_text, cta_link, image_url } = req.body || {};
  const uploaded = await uploadAvatarToSupabase(req.file);
  const { error } = await supabase.from('hero_slides').update({
    headline,
    subtitle,
    cta_text,
    cta_link,
    image_url: uploaded || image_url
  }).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update slide: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/slides/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('hero_slides').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

// --- TREASURY PORTAL ---

app.get('/admin/treasury', requireRole(['treasury', 'admin']), async (req, res) => {
  const [globals, { data: tithes, error }] = await Promise.all([
    getSiteGlobals(),
    supabase.from('tithe_offerings').select('*').order('created_at', { ascending: false }).limit(200)
  ]);

  if (error) return res.status(500).send(`Treasury DB Error: ${error.message}`);

  const mtnMerchant = globals.settings.mtn_merchant_code || process.env.MTN_MERCHANT_CODE || '54096340';
  const airtelMerchant = globals.settings.airtel_merchant_code || process.env.AIRTEL_MERCHANT_CODE || 'Coming Soon';
  const rows = tithes || [];

  res.render('admin/treasury', {
    title: 'Treasury Portal | Bethel SDA Kyanja',
    ...globals,
    tithes: rows,
    envelopes: rows,
    codesSaved: req.query.codes_saved === '1',
    mtnMerchant,
    airtelMerchant,
    codes: { mtn_code: mtnMerchant, airtel_code: airtelMerchant }
  });
});

app.post('/admin/treasury/codes', requireRole(['treasury', 'admin']), async (req, res) => {
  const body = req.body || {};
  const mtnCode = (body.mtn_merchant_code || body.mtn_code || '').trim() || '54096340';
  const airtelCode = (body.airtel_merchant_code || body.airtel_code || '').trim() || 'Coming Soon';

  const { error } = await supabase.from('church_settings').upsert([{
    id: 1,
    mtn_merchant_code: mtnCode,
    airtel_merchant_code: airtelCode,
    updated_at: new Date().toISOString()
  }]);

  if (error) return res.status(500).send(`Failed to save MoMo codes: ${error.message}. <a href="/admin/treasury">Back</a>`);
  res.redirect('/admin/treasury?codes_saved=1');
});

// --- ROSTER, FAMILIES, ELDERS, DEACONS ---

app.post('/admin/roster/add', requireRole(['admin']), async (req, res) => {
  const { member_id, role_type, sabbath_date, notes } = req.body || {};
  const { error } = await supabase.from('quarterly_duty_roster').insert([{
    member_id, role_type, sabbath_date, notes: notes || null
  }]);
  if (error) return res.status(500).send(`Failed to add to roster: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/roster/update/:id', requireRole(['admin']), async (req, res) => {
  const { sabbath_date, role_type, notes } = req.body || {};
  const { error } = await supabase.from('quarterly_duty_roster').update({
    sabbath_date, role_type, notes: notes || null
  }).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update roster: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/roster/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('quarterly_duty_roster').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/families/add', requireRole(['admin']), async (req, res) => {
  const { name, description } = req.body || {};
  const { error } = await supabase.from('church_families').insert([{ name: (name || '').trim(), description: description || null }]);
  if (error) return res.status(500).send(`Failed to add family: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/families/update/:id', requireRole(['admin']), async (req, res) => {
  const { name, description } = req.body || {};
  const { error } = await supabase.from('church_families').update({
    name: (name || '').trim(), description: description || null
  }).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update family: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/families/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('church_families').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/elders/add', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  const body = req.body || {};
  const full_name = (body.full_name || '').trim();
  if (!full_name) return res.status(400).send('Elder name is required. <a href="/admin/dashboard">Back</a>');

  const uploadedPhoto = await uploadAvatarToSupabase(req.file);
  const { error } = await supabase.from('members').insert([{
    full_name,
    gender: body.gender || 'Male',
    elder_title: (body.elder_title || 'Elder').trim(),
    email: (body.email || '').trim() || null,
    phone: (body.phone || '').trim() || null,
    whatsapp: (body.whatsapp || body.phone || '').trim() || null,
    bio: (body.bio || '').trim() || null,
    photo_url: uploadedPhoto || null,
    is_elder: true,
    show_email: body.show_email === 'on',
    show_phone: body.show_phone === 'on',
    show_whatsapp: body.show_whatsapp === 'on'
  }]);

  if (error) return res.status(500).send(`Failed to add elder: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/elders/update/:id', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  const body = req.body || {};
  const updates = {
    full_name: (body.full_name || '').trim(),
    elder_title: (body.elder_title || 'Elder').trim(),
    email: (body.email || '').trim() || null,
    phone: (body.phone || '').trim() || null,
    whatsapp: (body.whatsapp || body.phone || '').trim() || null,
    bio: (body.bio || '').trim() || null,
    show_email: body.show_email === 'on',
    show_phone: body.show_phone === 'on',
    show_whatsapp: body.show_whatsapp === 'on'
  };

  const uploadedPhoto = await uploadAvatarToSupabase(req.file);
  if (uploadedPhoto) updates.photo_url = uploadedPhoto;

  const { error } = await supabase.from('members').update(updates).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update elder: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/elders/delete/:id', requireRole(['admin']), async (req, res) => {
  const { error } = await supabase.from('members').delete().eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to delete elder: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/deacons/add', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  const body = req.body || {};
  const full_name = (body.full_name || '').trim();
  if (!full_name) return res.status(400).send('Deacon name is required. <a href="/admin/dashboard">Back</a>');

  const photo_url = await uploadAvatarToSupabase(req.file);
  const { error } = await supabase.from('members').insert([{
    full_name,
    gender: body.gender || 'Male',
    phone: (body.phone || '').trim() || null,
    whatsapp: (body.whatsapp || body.phone || '').trim() || null,
    deaconry_role: (body.deaconry_role || 'Deacon').trim(),
    photo_url: photo_url || null,
    is_deaconry: true
  }]);
  if (error) return res.status(500).send(`Failed to add deacon: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/deacons/update/:id', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  const body = req.body || {};
  const updates = {
    full_name: (body.full_name || '').trim(),
    phone: (body.phone || '').trim() || null,
    whatsapp: (body.whatsapp || body.phone || '').trim() || null,
    deaconry_role: (body.deaconry_role || 'Deacon').trim()
  };
  const photo_url = await uploadAvatarToSupabase(req.file);
  if (photo_url) updates.photo_url = photo_url;

  const { error } = await supabase.from('members').update(updates).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update deacon: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/deacons/delete/:id', requireRole(['admin']), async (req, res) => {
  const { error } = await supabase.from('members').delete().eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to delete deacon: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

// --- DEPARTMENTS, MINISTRIES, RESOURCES ---

app.post('/admin/departments/add', requireRole(['admin']), upload.single('head_photo_file'), async (req, res) => {
  const body = req.body || {};
  const headPhoto = await uploadAvatarToSupabase(req.file);
  const { error } = await supabase.from('departments').insert([{
    name: (body.name || '').trim(),
    elder_in_charge_id: body.elder_in_charge_id || null,
    head_name: (body.head_name || '').trim() || null,
    head_email: (body.head_email || '').trim() || null,
    head_phone: (body.head_phone || '').trim() || null,
    head_whatsapp: (body.head_whatsapp || '').trim() || null,
    head_message: (body.head_message || '').trim() || null,
    head_photo_url: headPhoto || null,
    show_email: body.show_email === 'on',
    show_phone: body.show_phone === 'on',
    show_whatsapp: body.show_whatsapp === 'on'
  }]);
  if (error) return res.status(500).send(`Failed to add department: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/departments/update/:id', requireRole(['admin']), upload.single('head_photo_file'), async (req, res) => {
  const body = req.body || {};
  const name = (body.name || '').trim();
  if (!name) return res.status(400).send('Department name is required. <a href="/admin/dashboard">Back</a>');

  const updates = {
    name,
    elder_in_charge_id: body.elder_in_charge_id || null,
    head_name: (body.head_name || '').trim() || null,
    head_email: (body.head_email || '').trim() || null,
    head_phone: (body.head_phone || '').trim() || null,
    head_whatsapp: (body.head_whatsapp || '').trim() || null,
    head_message: (body.head_message || '').trim() || null,
    show_email: body.show_email === 'on',
    show_phone: body.show_phone === 'on',
    show_whatsapp: body.show_whatsapp === 'on'
  };

  const uploadedPhoto = await uploadAvatarToSupabase(req.file);
  if (uploadedPhoto) updates.head_photo_url = uploadedPhoto;

  const { error } = await supabase.from('departments').update(updates).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update department: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/departments/delete/:id', requireRole(['admin']), async (req, res) => {
  const { error } = await supabase.from('departments').delete().eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to delete department: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/ministries/add', requireRole(['admin']), upload.single('image_file'), async (req, res) => {
  const body = req.body || {};
  const image_url = await uploadAvatarToSupabase(req.file);
  const { error } = await supabase.from('ministries').insert([{
    name: (body.name || '').trim(),
    head_name: (body.head_name || '').trim() || null,
    description: (body.description || '').trim() || null,
    meeting_time: (body.meeting_time || '').trim() || null,
    contact_phone: (body.contact_phone || '').trim() || null,
    contact_whatsapp: (body.contact_whatsapp || '').trim() || null,
    contact_email: (body.contact_email || '').trim() || null,
    image_url: image_url || null
  }]);
  if (error) return res.status(500).send(`Failed to add ministry: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/ministries/update/:id', requireRole(['admin']), upload.single('image_file'), async (req, res) => {
  const body = req.body || {};
  const updates = {
    name: (body.name || '').trim(),
    head_name: (body.head_name || '').trim() || null,
    description: (body.description || '').trim() || null,
    meeting_time: (body.meeting_time || '').trim() || null,
    contact_phone: (body.contact_phone || '').trim() || null,
    contact_whatsapp: (body.contact_whatsapp || '').trim() || null,
    contact_email: (body.contact_email || '').trim() || null
  };
  const image_url = await uploadAvatarToSupabase(req.file);
  if (image_url) updates.image_url = image_url;

  const { error } = await supabase.from('ministries').update(updates).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update ministry: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/ministries/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('ministries').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/resources/add', requireRole(['admin']), resourceUpload, async (req, res) => {
  const body = req.body || {};
  const isDevProject = String(body.category || '').trim() === 'Development Project';
  const files = req.files?.image_files || [];
  const galleryUrls = [];

  for (const f of files) {
    const url = await uploadFileToBucket(f, 'avatars', 'project');
    if (url) galleryUrls.push(url);
  }

  const docFile = req.files?.resource_file?.[0];
  const fileUrl = docFile ? await uploadFileToBucket(docFile, 'resources', 'doc') : null;

  const { error } = await supabase.from('resources_dev').insert([{
    title: (body.title || '').trim(),
    category: body.category || 'Development Project',
    summary: body.summary || null,
    target_amount: isDevProject ? (Number(body.target_amount) || null) : null,
    resource_url: body.resource_url || null,
    image_url: galleryUrls[0] || null,
    gallery_urls: galleryUrls,
    file_url: fileUrl,
    file_name: docFile ? docFile.originalname : null
  }]);
  if (error) return res.status(500).send(`Failed to add resource: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/resources/update/:id', requireRole(['admin']), resourceUpload, async (req, res) => {
  const body = req.body || {};
  const isDevProject = String(body.category || '').trim() === 'Development Project';
  const updates = {
    title: (body.title || '').trim(),
    category: body.category || 'Development Project',
    summary: body.summary || null,
    target_amount: isDevProject ? (Number(body.target_amount) || null) : null,
    resource_url: body.resource_url || null
  };

  const files = req.files?.image_files || [];
  if (files.length > 0) {
    const galleryUrls = [];
    for (const f of files) {
      const url = await uploadFileToBucket(f, 'avatars', 'project');
      if (url) galleryUrls.push(url);
    }
    updates.gallery_urls = galleryUrls;
    updates.image_url = galleryUrls[0];
  }

  const docFile = req.files?.resource_file?.[0];
  if (docFile) {
    const fileUrl = await uploadFileToBucket(docFile, 'resources', 'doc');
    if (fileUrl) {
      updates.file_url = fileUrl;
      updates.file_name = docFile.originalname;
    }
  }

  const { error } = await supabase.from('resources_dev').update(updates).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update resource: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/resources/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('resources_dev').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

// --- SETTINGS, SCHEDULE, MEDIA, FLYERS, GALLERIES ---

app.post('/admin/settings/update', requireRole(['admin']), async (req, res) => {
  const { pastor_whatsapp, facebook_url, youtube_url, instagram_url, tiktok_url, x_url, x_handle } = req.body || {};
  const cleanPhone = (pastor_whatsapp || '').replace(/[^0-9]/g, '');
  const normalizedX = normalizeXUrl(x_url || x_handle);

  const { error } = await supabase.from('church_settings').upsert([{
    id: 1,
    pastor_whatsapp: cleanPhone || '256700000000',
    facebook_url,
    youtube_url,
    instagram_url,
    tiktok_url,
    x_url: normalizedX,
    updated_at: new Date().toISOString()
  }]);

  if (error) return res.status(500).send(`Failed to save settings: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/schedule/add', requireRole(['admin']), async (req, res) => {
  const { program_title, schedule_day, time_slot, sort_order } = req.body || {};
  const { error } = await supabase.from('fellowship_schedule').insert([{
    program_title, schedule_day, time_slot, sort_order: Number(sort_order) || 10
  }]);
  if (error) return res.status(500).send(`Failed to add program: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/schedule/update/:id', requireRole(['admin']), async (req, res) => {
  const { program_title, schedule_day, time_slot, sort_order } = req.body || {};
  await supabase.from('fellowship_schedule').update({
    program_title,
    schedule_day,
    time_slot,
    sort_order: Number(sort_order) || 10
  }).eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/schedule/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('fellowship_schedule').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/members/promote', requireRole(['admin']), upload.single('photo_file'), async (req, res) => {
  const body = req.body || {};
  if (!body.member_id) return res.status(400).send('Please select a member. <a href="/admin/dashboard">Back</a>');

  const updates = {};
  if (body.is_elder === 'on') {
    updates.is_elder = true;
    updates.elder_title = body.elder_title || 'Elder';
  }
  if (body.is_deaconry === 'on') {
    updates.is_deaconry = true;
    updates.deaconry_role = body.deaconry_role || 'Deacon';
  }
  if (body.bio && body.bio.trim()) updates.bio = body.bio.trim();

  const uploadedUrl = await uploadAvatarToSupabase(req.file);
  if (uploadedUrl) updates.photo_url = uploadedUrl;

  const { error } = await supabase.from('members').update(updates).eq('id', body.member_id);
  if (error) return res.status(500).send(`Promote error: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/flyers/add', requireRole(['admin']), upload.single('flyer_file'), async (req, res) => {
  try {
    const body = req.body || {};
    const title = (body.title || '').trim();
    if (!title) return res.status(400).send('Flyer title is required. <a href="/admin/dashboard">Back</a>');

    const uploadedUrl = await uploadAvatarToSupabase(req.file);
    const finalImageUrl = uploadedUrl || (body.image_url && body.image_url.trim()) || null;
    if (!finalImageUrl) return res.status(400).send('Please upload a flyer image or provide an image URL. <a href="/admin/dashboard">Back</a>');

    const { error } = await supabase.from('event_flyers').insert([{
      title,
      event_date: body.event_date || null,
      description: (body.description || '').trim() || null,
      image_url: finalImageUrl,
      is_active: true
    }]);

    if (error) return res.status(500).send(`Failed to publish flyer: ${error.message}. <a href="/admin/dashboard">Back</a>`);
    return res.redirect('/admin/dashboard?saved=1');
  } catch (err) {
    return res.status(500).send(`Flyer upload error: ${err.message}. <a href="/admin/dashboard">Back</a>`);
  }
});

app.post('/admin/flyers/update/:id', requireRole(['admin']), upload.single('flyer_file'), async (req, res) => {
  const { title, event_date, description } = req.body || {};
  const uploaded = await uploadAvatarToSupabase(req.file);
  const updates = { title, event_date: event_date || null, description: description || null };
  if (uploaded) updates.image_url = uploaded;
  const { error } = await supabase.from('event_flyers').update(updates).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update flyer: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/flyers/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('event_flyers').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/media/add', requireRole(['admin']), async (req, res) => {
  const { title, category, youtube_url, embed_id, featured } = req.body || {};
  const { error } = await supabase.from('media_links').insert([{
    title, category, youtube_url, embed_id, featured: featured === 'on'
  }]);
  if (error) return res.status(500).send(`Failed to publish media: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/media/update/:id', requireRole(['admin']), async (req, res) => {
  const { title, category, youtube_url, embed_id } = req.body || {};
  const { error } = await supabase.from('media_links').update({
    title, category, youtube_url: youtube_url || null, embed_id: embed_id || null
  }).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update media: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/media/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('media_links').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/galleries/add', requireRole(['admin']), async (req, res) => {
  const { sabbath_date, title, drive_folder_url } = req.body || {};
  const drive_folder_id = extractDriveFolderId(drive_folder_url);
  if (drive_folder_id) {
    const { error } = await supabase.from('sabbath_galleries').insert([{
      sabbath_date, title, drive_folder_id, drive_folder_url
    }]);
    if (error) return res.status(500).send(`Failed to publish album: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  }
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/galleries/update/:id', requireRole(['admin']), async (req, res) => {
  const { title, sabbath_date, drive_folder_url } = req.body || {};
  const drive_folder_id = extractDriveFolderId(drive_folder_url);
  const { error } = await supabase.from('sabbath_galleries').update({
    title, sabbath_date: sabbath_date || null, drive_folder_url, drive_folder_id
  }).eq('id', req.params.id);
  if (error) return res.status(500).send(`Failed to update album: ${error.message}. <a href="/admin/dashboard">Back</a>`);
  res.redirect('/admin/dashboard?saved=1');
});

app.post('/admin/galleries/delete/:id', requireRole(['admin']), async (req, res) => {
  await supabase.from('sabbath_galleries').delete().eq('id', req.params.id);
  res.redirect('/admin/dashboard?saved=1');
});

// --- ATTENDANCE PORTAL ---

app.get('/admin/attendance', requireRole(['attendance', 'admin']), async (req, res) => {
  const [
    globals,
    { data: history },
    { data: members },
    { data: families },
    checkinsRes
  ] = await Promise.all([
    getSiteGlobals(),
    supabase.from('sabbath_attendance').select('*').order('sabbath_date', { ascending: false }).limit(12),
    supabase.from('members').select('*').order('full_name', { ascending: true }),
    supabase.from('church_families').select('name').order('name', { ascending: true }),
    supabase.from('member_checkins').select('member_id, sabbath_date, checked_in_at').order('checked_in_at', { ascending: false }).limit(500)
  ]);

  const memberList = members || [];
  const checkins = checkinsRes?.error ? [] : (checkinsRes?.data || []);
  const defaultFamilies = ['Shepherds', 'Apostles', 'Prophets', 'Kings', 'Disciples', 'Children', 'Visitors'];
  const familyNames = Array.from(new Set([
    ...(families || []).map(f => f.name).filter(Boolean),
    ...defaultFamilies
  ]));

  const familyCounts = familyNames.map(name => ({
    name,
    count: memberList.filter(m => (m.family_name || '').toLowerCase() === name.toLowerCase()).length
  }));

  res.render('admin/attendance', {
    title: 'Sabbath Attendance | Deaconry Portal',
    ...globals,
    history: history || [],
    members: memberList,
    totalMembers: memberList.length,
    familyCounts,
    checkins,
    saved: req.query.saved === '1'
  });
});

app.post('/admin/attendance/members', requireRole(['attendance', 'admin']), async (req, res) => {
  const ajax = isAjaxRequest(req);
  try {
    const b = req.body || {};
    const fullName = String(b.full_name || '').trim();
    const phone = String(b.phone || '').trim();
    if (!fullName || !phone) {
      const msg = 'Full name and primary phone number are required.';
      return ajax
        ? res.status(400).json({ ok: false, error: msg })
        : res.redirect('/admin/attendance?error=1#panel-members');
    }

    const safeName = escapePostgrestOrValue(fullName);
    const safePhone = escapePostgrestOrValue(phone);
    const { data: existingDup, error: dupErr } = await supabase
      .from('members')
      .select('id, full_name, phone')
      .or(`full_name.ilike.${safeName},phone.eq.${safePhone}`)
      .limit(1);

    if (!dupErr && Array.isArray(existingDup) && existingDup.length > 0) {
      const msg = 'User already exists.';
      return ajax
        ? res.status(409).json({ ok: false, error: msg })
        : res.redirect('/admin/attendance?error=1#panel-members');
    }

    const isVisitor = b.is_visitor === '1' || b.is_visitor === true || b.baptized === 'no';
    const isChild = b.is_child === '1' || b.is_child === true || b.age_group === 'Child';

    const payload = {
      full_name: fullName,
      family_name: String(b.family_name || (isVisitor ? 'Visitors' : '')).trim() || null,
      gender: String(b.gender || 'Male').trim(),
      age_group: isChild ? 'Child' : String(b.age_group || 'Adult').trim(),
      is_child: isChild,
      is_visitor: isVisitor,
      baptized: !isVisitor,
      phone,
      whatsapp: String(b.whatsapp || phone).trim() || null,
      residence: String(b.residence || '').trim() || null,
      marital_status: String(b.marital_status || 'Single').trim(),
      married_group: String(b.married_group || '').trim() || null,
      classes: normalizeClasses(b),
      partner_id: b.partner_id || null,
      father_id: b.father_id || null,
      mother_id: b.mother_id || null,
      visitor_church: String(b.visitor_church || '').trim() || null,
      visitor_source: String(b.visitor_source || '').trim() || null,
      visitor_remarks: String(b.visitor_remarks || '').trim() || null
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

app.post('/admin/attendance/checkin', requireRole(['attendance', 'admin']), async (req, res) => {
  try {
    const { member_id, sabbath_date, checked } = req.body || {};
    if (!member_id) {
      return res.status(400).json({ ok: false, error: 'member_id is required.' });
    }
    const targetDate = String(sabbath_date || new Date().toISOString().split('T')[0]).slice(0, 10);

    if (checked) {
      const { error } = await supabase
        .from('member_checkins')
        .upsert([{
          member_id,
          sabbath_date: targetDate,
          checked_in_at: new Date().toISOString()
        }], { onConflict: 'member_id,sabbath_date' });
      if (error) throw error;
    } else {
      const { error } = await supabase
        .from('member_checkins')
        .delete()
        .eq('member_id', member_id)
        .eq('sabbath_date', targetDate);
      if (error) throw error;
    }

    return res.json({ ok: true, member_id, sabbath_date: targetDate, checked: Boolean(checked) });
  } catch (err) {
    console.error('POST /admin/attendance/checkin error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Failed to sync check-in.' });
  }
});

app.post('/admin/attendance', requireRole(['attendance', 'admin']), async (req, res) => {
  const body = req.body || {};
  const { error } = await supabase.from('sabbath_attendance').upsert([{
    sabbath_date: body.sabbath_date,
    sabbath_school_count: Number(body.sabbath_school_count) || 0,
    divine_service_adults: Number(body.divine_service_adults) || 0,
    youth_count: Number(body.youth_count) || 0,
    children_count: Number(body.children_count) || 0,
    visitors_count: Number(body.visitors_count) || 0,
    recorded_by: body.recorded_by,
    notes: body.notes
  }], { onConflict: 'sabbath_date' });

  if (error) return res.status(500).send(`Failed to save attendance: ${error.message}`);
  res.redirect('/admin/attendance?saved=1');
});

app.post('/admin/members/update/:id', requireRole(['attendance', 'admin']), async (req, res) => {
  const b = req.body || {};
  const { error } = await supabase.from('members').update({
    full_name: (b.full_name || '').trim(),
    gender: b.gender || 'Male',
    phone: (b.phone || '').trim() || null,
    whatsapp: (b.whatsapp || b.phone || '').trim() || null,
    residence: (b.residence || '').trim() || null,
    family_name: (b.family_name || '').trim() || null,
    marital_status: b.marital_status || 'Single',
    age_group: b.age_group || 'Adult',
    baptized: b.baptized === 'yes',
    married_group: (b.married_group || '').trim() || null,
    class_name: (b.class_name || '').trim() || null
  }).eq('id', req.params.id);

  if (error) return res.status(500).send(`Failed to update member: ${error.message}. <a href="/admin/attendance">Back</a>`);
  return res.redirect('/admin/attendance?saved=1#panel-members');
});

app.post('/admin/members/delete/:id', requireRole(['attendance', 'admin']), async (req, res) => {
  const ajax = isAjaxRequest(req);
  const { error } = await supabase.from('members').delete().eq('id', req.params.id);
  if (error) {
    return ajax
      ? res.status(500).json({ ok: false, error: error.message })
      : res.status(500).send(`Failed to delete member: ${error.message}. <a href="/admin/attendance">Back</a>`);
  }
  return ajax
    ? res.json({ ok: true, id: req.params.id })
    : res.redirect('/admin/attendance?saved=1#panel-members');
});

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Bethel SDA Kyanja running on http://localhost:${PORT}`));
}

module.exports = app;