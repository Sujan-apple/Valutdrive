// ===================================================
//  VaultDrive – Express Backend  (v3 – with vehicle photos)
// ===================================================
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = 3000;

// ── Paths ────────────────────────────────────────────
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'vehicles.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

[DATA_DIR, UPLOADS_DIR].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify({ vehicles: [] }, null, 2));
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, JSON.stringify({ users: [] }, null, 2));

// ── Multer configs ───────────────────────────────────
function makeStorage(dest) {
    return multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, dest),
        filename: (_req, file, cb) => {
            const ext = path.extname(file.originalname);
            const safe = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
            cb(null, `${Date.now()}_${safe}${ext}`);
        },
    });
}

const imageFilter = (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/jpg', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only image files allowed for vehicle photos'), false);
};
const docFilter = (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/jpg', 'application/pdf'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only PDF, JPG and PNG files are allowed'), false);
};

const uploadPhoto = multer({ storage: makeStorage(UPLOADS_DIR), fileFilter: imageFilter, limits: { fileSize: 10 * 1024 * 1024 } });
const uploadDoc = multer({ storage: makeStorage(UPLOADS_DIR), fileFilter: docFilter, limits: { fileSize: 10 * 1024 * 1024 } });

// ── Middleware ────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOADS_DIR));

// ── DB helpers ────────────────────────────────────────
function readDB() { try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { return { vehicles: [] }; } }
function writeDB(d) { fs.writeFileSync(DB_FILE, JSON.stringify(d, null, 2), 'utf8'); }
function err(res, s, m) { return res.status(s).json({ error: m }); }

function readUsersDB() { try { return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); } catch { return { users: [] }; } }
function writeUsersDB(d) { fs.writeFileSync(USERS_FILE, JSON.stringify(d, null, 2), 'utf8'); }

// ── Auth helpers & token verification ─────────────────
const JWT_SECRET = crypto.randomBytes(32).toString('hex');

function generateToken(userId) {
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000; // 24 hours
    const data = `${userId}.${expiresAt}`;
    const sig = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('hex');
    return `${data}.${sig}`;
}

function verifyToken(token) {
    try {
        if (!token) return null;
        const parts = token.split('.');
        if (parts.length !== 3) return null;
        const [userId, expiresAt, sig] = parts;
        if (Date.now() > parseInt(expiresAt)) return null;
        const data = `${userId}.${expiresAt}`;
        const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('hex');
        const bufferSig = Buffer.from(sig);
        const bufferExpected = Buffer.from(expectedSig);
        if (bufferSig.length === bufferExpected.length && crypto.timingSafeEqual(bufferSig, bufferExpected)) {
            return userId;
        }
    } catch (e) {}
    return null;
}

function hashPassword(password, salt) {
    return crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
}

function requireAuth(req, res, next) {
    let token = null;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.substring(7);
    } else if (req.query && req.query.token) {
        token = req.query.token;
    }

    if (!token) {
        return err(res, 401, 'Authentication token required');
    }
    const userId = verifyToken(token);
    if (!userId) {
        return err(res, 401, 'Invalid or expired authentication token');
    }
    const usersDb = readUsersDB();
    const user = usersDb.users.find(u => u.id === userId);
    if (!user) {
        return err(res, 401, 'User no longer exists');
    }
    req.user = { id: user.id, username: user.username };
    next();
}

// ======================================================
//  AUTH ROUTES
// ======================================================

app.post('/api/auth/register', (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        return err(res, 400, 'Username and password are required');
    }
    const cleanUsername = username.trim();
    if (cleanUsername.length < 3) {
        return err(res, 400, 'Username must be at least 3 characters');
    }
    if (password.length < 6) {
        return err(res, 400, 'Password must be at least 6 characters');
    }

    const db = readUsersDB();
    if (db.users.some(u => u.username.toLowerCase() === cleanUsername.toLowerCase())) {
        return err(res, 400, 'Username is already taken');
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPassword(password, salt);
    const userId = uuidv4();

    const newUser = {
        id: userId,
        username: cleanUsername,
        passwordHash: hash,
        salt: salt,
        createdAt: new Date().toISOString()
    };

    db.users.push(newUser);
    writeUsersDB(db);

    // Migration Strategy: if this is the first user registered, assign any existing ownerless vehicles to them.
    const isFirstUser = db.users.length === 1;
    if (isFirstUser) {
        const vDb = readDB();
        let migratedCount = 0;
        vDb.vehicles.forEach(v => {
            if (!v.userId) {
                v.userId = userId;
                migratedCount++;
            }
        });
        if (migratedCount > 0) {
            writeDB(vDb);
            console.log(`[Migration] Assigned ${migratedCount} existing ownerless vehicles to the first user: ${cleanUsername}`);
        }
    }

    const token = generateToken(userId);
    res.status(201).json({
        token,
        user: { id: userId, username: cleanUsername }
    });
});

app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        return err(res, 400, 'Username and password are required');
    }

    const db = readUsersDB();
    const user = db.users.find(u => u.username.toLowerCase() === username.trim().toLowerCase());
    if (!user) {
        return err(res, 401, 'Invalid username or password');
    }

    const hash = hashPassword(password, user.salt);
    if (hash !== user.passwordHash) {
        return err(res, 401, 'Invalid username or password');
    }

    const token = generateToken(user.id);
    res.json({
        token,
        user: { id: user.id, username: user.username }
    });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
});

// ======================================================
//  VEHICLE ROUTES
// ======================================================

app.get('/api/vehicles', requireAuth, (req, res) => {
    const db = readDB();
    const userVehicles = db.vehicles.filter(v => v.userId === req.user.id);
    res.json(userVehicles);
});

app.post('/api/vehicles', requireAuth, (req, res) => {
    const { name, make, model, year, reg, type, color } = req.body;
    if (!name || !make || !model) return err(res, 400, 'name, make and model are required');
    const db = readDB();
    const v = {
        id: uuidv4(),
        userId: req.user.id,
        name, make, model,
        year: year || '', reg: reg || '', type: type || 'car', color: color || '#6366f1',
        photoPath: null, documents: [], createdAt: new Date().toISOString()
    };
    db.vehicles.push(v);
    writeDB(db);
    res.status(201).json(v);
});

// POST /api/vehicles/:id/photo  – upload/replace vehicle cover photo
app.post('/api/vehicles/:id/photo', requireAuth, uploadPhoto.single('photo'), (req, res) => {
    if (!req.file) return err(res, 400, 'No image file provided');
    const db = readDB();
    const v = db.vehicles.find(x => x.id === req.params.id && x.userId === req.user.id);
    if (!v) {
        try { fs.unlinkSync(req.file.path); } catch (e) {}
        return err(res, 404, 'Vehicle not found');
    }
    // Delete old photo if exists
    if (v.photoPath) {
        const old = path.join(UPLOADS_DIR, path.basename(v.photoPath));
        if (fs.existsSync(old)) {
            try { fs.unlinkSync(old); } catch (e) {}
        }
    }
    v.photoPath = `/uploads/${req.file.filename}`;
    writeDB(db);
    res.json({ photoPath: v.photoPath });
});

app.delete('/api/vehicles/:id', requireAuth, (req, res) => {
    const db = readDB();
    const idx = db.vehicles.findIndex(v => v.id === req.params.id && v.userId === req.user.id);
    if (idx === -1) return err(res, 404, 'Vehicle not found');
    // Delete all files
    const v = db.vehicles[idx];
    if (v.photoPath) {
        const f = path.join(UPLOADS_DIR, path.basename(v.photoPath));
        if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch (e) {} }
    }
    v.documents.forEach(d => {
        if (d.filePath) {
            const f = path.join(UPLOADS_DIR, path.basename(d.filePath));
            if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch (e) {} }
        }
    });
    db.vehicles.splice(idx, 1);
    writeDB(db);
    res.json({ message: 'Vehicle deleted' });
});

// ======================================================
//  DOCUMENT ROUTES
// ======================================================

app.post('/api/vehicles/:vid/documents', requireAuth, uploadDoc.single('file'), (req, res) => {
    const db = readDB();
    const v = db.vehicles.find(x => x.id === req.params.vid && x.userId === req.user.id);
    if (!v) {
        if (req.file) { try { fs.unlinkSync(req.file.path); } catch (e) {} }
        return err(res, 404, 'Vehicle not found');
    }
    const { type, name, issue, expiry, number, provider, notes } = req.body;
    if (!type || !name) {
        if (req.file) { try { fs.unlinkSync(req.file.path); } catch (e) {} }
        return err(res, 400, 'type and name are required');
    }
    const doc = {
        id: uuidv4(), type, name,
        issue: issue || '', expiry: expiry || '', number: number || '', provider: provider || '', notes: notes || '',
        filePath: req.file ? `/uploads/${req.file.filename}` : null,
        fileName: req.file ? req.file.originalname : null,
        fileMimeType: req.file ? req.file.mimetype : null,
        fileSize: req.file ? req.file.size : null,
        addedAt: new Date().toISOString()
    };
    v.documents.push(doc);
    writeDB(db);
    res.status(201).json(doc);
});

app.delete('/api/vehicles/:vid/documents/:did', requireAuth, (req, res) => {
    const db = readDB();
    const v = db.vehicles.find(x => x.id === req.params.vid && x.userId === req.user.id);
    if (!v) return err(res, 404, 'Vehicle not found');
    const idx = v.documents.findIndex(d => d.id === req.params.did);
    if (idx === -1) return err(res, 404, 'Document not found');
    const doc = v.documents[idx];
    if (doc.filePath) {
        const f = path.join(UPLOADS_DIR, path.basename(doc.filePath));
        if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch (e) {} }
    }
    v.documents.splice(idx, 1);
    writeDB(db);
    res.json({ message: 'Document deleted' });
});

function streamFile(res, doc, disposition) {
    if (!doc.filePath) return err(res, 404, 'No file attached to this document');
    const fp = path.join(UPLOADS_DIR, path.basename(doc.filePath));
    if (!fs.existsSync(fp)) return err(res, 404, 'File not found on server');
    res.setHeader('Content-Disposition', `${disposition}; filename="${doc.fileName || 'document'}"`);
    res.setHeader('Content-Type', doc.fileMimeType || 'application/octet-stream');
    fs.createReadStream(fp).pipe(res);
}

app.get('/api/documents/:vid/:did/view', requireAuth, (req, res) => {
    const { vehicles } = readDB();
    const v = vehicles.find(x => x.id === req.params.vid && x.userId === req.user.id);
    if (!v) return err(res, 404, 'Vehicle not found');
    const doc = v.documents.find(d => d.id === req.params.did);
    if (!doc) return err(res, 404, 'Doc not found');
    streamFile(res, doc, 'inline');
});

app.get('/api/documents/:vid/:did/download', requireAuth, (req, res) => {
    const { vehicles } = readDB();
    const v = vehicles.find(x => x.id === req.params.vid && x.userId === req.user.id);
    if (!v) return err(res, 404, 'Vehicle not found');
    const doc = v.documents.find(d => d.id === req.params.did);
    if (!doc) return err(res, 404, 'Doc not found');
    streamFile(res, doc, 'attachment');
});

// ── Error handler ─────────────────────────────────────
app.use((e, _req, res, _next) => {
    if (e) return res.status(400).json({ error: e.message });
});

app.get('*', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.listen(PORT, () => {
    console.log(`\n✅  VaultDrive running → http://localhost:${PORT}`);
    console.log(`📁  Data: ${DATA_DIR}`);
    console.log(`📎  Uploads: ${UPLOADS_DIR}\n`);
});
