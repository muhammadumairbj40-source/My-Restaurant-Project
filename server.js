// server.js - small Express backend for the restaurant site.
// Data lives in data.json so there is nothing else to install or set up.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, 'data.json');
const STATUSES = ['new', 'confirmed', 'preparing', 'out for delivery', 'ready', 'completed', 'cancelled'];
const TYPES = ['delivery', 'pickup', 'dine-in'];

// ---------- tiny database helpers ----------
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex');
}
function checkPassword(password, stored) {
  const [salt] = stored.split(':');
  return hashPassword(password, salt) === stored;
}
function save() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

function seedMenu() {
  const dish = (id, name, category, price, desc, featured = false) =>
    ({ id, name, category, price, desc, featured, available: true, image: `/images/dish-${id}.jpg` });
  return [
    dish(1, 'Ember Grilled Salmon', 'Mains', 2400, 'Fillet seared over charcoal, glazed with chilli-honey, served with seasonal greens.', true),
    dish(2, 'Crispy Spiced Chicken', 'Mains', 1450, 'Double-fried chicken pieces tossed in our house spice blend.', true),
    dish(3, 'Fire Veg Stir Fry', 'Mains', 1100, 'Peppers, broccoli and sesame in a smoky wok sauce.', true),
    dish(4, 'Chicken Karahi (Half)', 'Mains', 1800, 'Slow-cooked in tomatoes, ginger and green chilli. Serves 2.'),
    dish(5, 'Seekh Kebab Platter', 'Starters', 950, 'Four juicy beef kebabs with mint chutney.'),
    dish(6, 'Smoked Wings', 'Starters', 850, 'Eight wings with a sticky BBQ glaze.'),
    dish(7, 'Garlic Naan', 'Sides', 120, 'Fresh from the tandoor.'),
    dish(8, 'Fresh Lime Soda', 'Drinks', 250, 'Sweet, salty or mixed.'),
    dish(9, 'Gulab Jamun (3 pcs)', 'Desserts', 400, 'Warm, with a touch of cardamom syrup.')
  ];
}

function load() {
  if (fs.existsSync(DB_FILE)) return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  return {
    users: [{
      id: 1, name: 'Manager', role: 'manager', phone: '',
      email: process.env.MANAGER_EMAIL || 'manager@restaurant.local',
      password: hashPassword(process.env.MANAGER_PASSWORD || 'change-me-123')
    }],
    orders: [], sessions: {},
    settings: { deliveryFee: 150, minDelivery: 800 },
    menu: seedMenu()
  };
}
const db = load();
save();
if (!fs.existsSync(path.join(__dirname, 'public', 'index.html')))
  console.log('Warning: public/index.html not found. Keep the folder layout from README.txt (html files go inside "public").');

// ---------- middleware ----------
const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use((req, res, next) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const userId = db.sessions[token];
  req.user = userId ? db.users.find(u => u.id === userId) : null;
  req.token = token;
  next();
});
const needLogin = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: 'Please log in first.' });
const needManager = (req, res, next) =>
  req.user && req.user.role === 'manager' ? next() : res.status(403).json({ error: 'Managers only.' });

// ---------- live updates (Server-Sent Events) ----------
// Browsers keep one open connection to /api/stream and we push small events down it.
const clients = new Set();   // each one: { res, user, track }
const send = (client, event, data) => client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const publicOrder = ({ key, ...rest }) => rest;   // the secret tracking key never leaves the server

// tell the managers, the customer who owns the order, and a guest tracking it with its key
function pushOrder(event, order) {
  for (const c of clients) {
    const isManager = c.user && c.user.role === 'manager';
    const isOwner = c.user && order.userId === c.user.id;
    const isTracking = c.track === `${order.id}:${order.key}`;
    if (isManager || isOwner || isTracking) send(c, event, publicOrder(order));
  }
}
const pushMenu = () => clients.forEach(c => send(c, 'menu', {}));

app.get('/api/stream', (req, res) => {
  const userId = db.sessions[req.query.token];
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const client = { res, user: userId ? db.users.find(u => u.id === userId) : null, track: req.query.track };
  clients.add(client);
  const beat = setInterval(() => res.write(': ping\n\n'), 25000);   // keeps proxies from closing the line
  req.on('close', () => { clearInterval(beat); clients.delete(client); });
});

const publicUser = u => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role });
const startSession = user => {
  const token = crypto.randomBytes(24).toString('hex');
  db.sessions[token] = user.id;
  save();
  return { token, user: publicUser(user) };
};

// ---------- accounts ----------
app.post('/api/signup', (req, res) => {
  const { name, email, phone, password } = req.body;
  if (!name || !email || !phone || !password) return res.status(400).json({ error: 'Please fill in every field.' });
  if (password.length < 6) return res.status(400).json({ error: 'Password needs at least 6 characters.' });
  const cleanEmail = email.trim().toLowerCase();
  if (db.users.some(u => u.email === cleanEmail)) return res.status(409).json({ error: 'That email is already registered.' });
  const user = { id: Date.now(), name: name.trim(), email: cleanEmail, phone: phone.trim(), role: 'customer', password: hashPassword(password) };
  db.users.push(user);
  res.json(startSession(user));
});

app.post('/api/login', (req, res) => {
  const { email = '', password = '' } = req.body;
  const user = db.users.find(u => u.email === email.trim().toLowerCase());
  if (!user || !checkPassword(password, user.password)) return res.status(401).json({ error: 'Wrong email or password.' });
  res.json(startSession(user));
});

app.post('/api/logout', (req, res) => { delete db.sessions[req.token]; save(); res.json({ ok: true }); });
app.get('/api/me', needLogin, (req, res) => res.json(publicUser(req.user)));

// ---------- menu ----------
app.get('/api/menu', (req, res) => res.json({ menu: db.menu, settings: db.settings }));

// ---------- orders ----------
app.post('/api/orders', (req, res) => {
  const { name, phone, email, type, address, table, when, payment, notes, items } = req.body;
  if (!name || !phone) return res.status(400).json({ error: 'Name and phone number are required.' });
  if (!TYPES.includes(type)) return res.status(400).json({ error: 'Choose delivery, pickup or dine-in.' });
  if (type === 'delivery' && !address) return res.status(400).json({ error: 'Delivery address is required.' });
  if (type === 'dine-in' && !table) return res.status(400).json({ error: 'Please enter your table number.' });
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'Your cart is empty.' });

  // never trust prices from the browser - work them out again here
  const lines = [];
  for (const it of items) {
    const dish = db.menu.find(d => d.id === it.id);
    const qty = Math.min(Math.max(parseInt(it.qty) || 0, 1), 50);
    if (!dish || !dish.available) return res.status(400).json({ error: 'An item in your cart is no longer available.' });
    lines.push({ id: dish.id, name: dish.name, price: dish.price, qty, note: String(it.note || '').slice(0, 120) });
  }
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  if (type === 'delivery' && subtotal < db.settings.minDelivery)
    return res.status(400).json({ error: `Minimum order for delivery is Rs. ${db.settings.minDelivery}.` });
  const deliveryFee = type === 'delivery' ? db.settings.deliveryFee : 0;

  const order = {
    id: 1000 + db.orders.length + 1,
    userId: req.user ? req.user.id : null,
    createdAt: new Date().toISOString(),
    status: 'new',
    key: crypto.randomBytes(8).toString('hex'),   // lets a guest follow this one order live
    customer: { name: String(name).slice(0, 80), phone: String(phone).slice(0, 25), email: String(email || '').slice(0, 80) },
    type, address: String(address || '').slice(0, 250), table: String(table || '').slice(0, 10),
    when: when || 'ASAP', payment: payment || 'cash', notes: String(notes || '').slice(0, 300),
    items: lines, subtotal, deliveryFee, total: subtotal + deliveryFee
  };
  db.orders.push(order);
  save();
  pushOrder('order:new', order);
  res.json(order);   // the person who placed it gets the key back
});

// orders placed before logging in can be attached to the account using each order's secret key
app.post('/api/claim-orders', needLogin, (req, res) => {
  let claimed = 0;
  for (const g of req.body.orders || []) {
    const order = db.orders.find(o => o.id === Number(g.id) && o.key === g.key && !o.userId);
    if (order) { order.userId = req.user.id; claimed++; }
  }
  if (claimed) save();
  res.json({ claimed });
});

app.get('/api/my-orders', needLogin, (req, res) =>
  res.json(db.orders.filter(o => o.userId === req.user.id).reverse().map(publicOrder)));

// ---------- manager ----------
// The manager screen is not in the public folder. The server only hands it to a logged-in manager.
app.get('/api/manager/panel', needManager, (req, res) =>
  res.sendFile(path.join(__dirname, 'private', 'manager-panel.html')));

app.get('/api/manager/orders', needManager, (req, res) => res.json(db.orders.slice().reverse().map(publicOrder)));

app.patch('/api/manager/orders/:id', needManager, (req, res) => {
  const order = db.orders.find(o => o.id === Number(req.params.id));
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Unknown status.' });
  order.status = req.body.status;
  save();
  pushOrder('order:update', order);
  res.json(publicOrder(order));
});

app.post('/api/manager/menu', needManager, (req, res) => {
  const { name, category, price, desc } = req.body;
  if (!name || !category || !(Number(price) > 0)) return res.status(400).json({ error: 'Name, category and a price are required.' });
  const id = Math.max(0, ...db.menu.map(d => d.id)) + 1;
  const dish = { id, name, category, price: Number(price), desc: desc || '', featured: false, available: true, image: `/images/dish-${id}.jpg` };
  db.menu.push(dish);
  save();
  pushMenu();
  res.json(dish);
});

app.patch('/api/manager/menu/:id', needManager, (req, res) => {
  const dish = db.menu.find(d => d.id === Number(req.params.id));
  if (!dish) return res.status(404).json({ error: 'Dish not found.' });
  for (const key of ['name', 'category', 'desc', 'available', 'featured']) if (key in req.body) dish[key] = req.body[key];
  if ('price' in req.body && Number(req.body.price) > 0) dish.price = Number(req.body.price);
  save();
  pushMenu();
  res.json(dish);
});

app.delete('/api/manager/menu/:id', needManager, (req, res) => {
  db.menu = db.menu.filter(d => d.id !== Number(req.params.id));
  save();
  pushMenu();
  res.json({ ok: true });
});

app.patch('/api/manager/settings', needManager, (req, res) => {
  const fee = Number(req.body.deliveryFee), min = Number(req.body.minDelivery);
  if (fee >= 0) db.settings.deliveryFee = fee;
  if (min >= 0) db.settings.minDelivery = min;
  save();
  pushMenu();
  res.json(db.settings);
});

app.listen(PORT, () => console.log(`Restaurant site running at http://localhost:${PORT}`));
