'use strict';

// One-process classroom game server. Rooms and scores intentionally live in memory.
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const AdmZip = require('adm-zip');
const { XMLParser, XMLValidator } = require('fast-xml-parser');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server);
const ROOT = __dirname;
const MEDIA_DIR = path.join(ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
app.use(express.json({ limit: '100kb' }));
app.use('/media', express.static(MEDIA_DIR));
app.use(express.static(path.join(ROOT, 'public')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(_req, file, done) {
    if (/\.xml$/i.test(file.originalname) || /xml/i.test(file.mimetype)) return done(null, true);
    done(new Error('Please upload an XML file.'));
  }
});
const zipUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
  processEntities: true
});
const rooms = new Map();
const SECTION_TYPES = new Set(['meaning', 'match', 'fill', 'answer']);
const list = (value) => value == null ? [] : Array.isArray(value) ? value : [value];
const textValue = (value) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

function parseExam(xml) {
  const validation = XMLValidator.validate(xml);
  if (validation !== true) throw new Error(`Invalid XML: ${validation.err?.msg || 'please check the XML syntax.'}`);
  let parsed;
  try { parsed = parser.parse(xml); } catch { throw new Error('Could not read the XML exam.'); }
  const root = parsed.exam;
  if (!root || typeof root !== 'object') throw new Error('The XML must have an <exam> root element.');
  const sections = list(root.section);
  if (!sections.length) throw new Error('Add at least one <section> to the exam.');
  const errors = [];
  let questionCount = 0;
  const exam = {
    title: textValue(root['@_title']) || 'தமிழ் பயிற்சி விளையாட்டு',
    sections: sections.map((section, si) => {
      const type = textValue(section['@_type']);
      const name = textValue(section['@_name']);
      if (!SECTION_TYPES.has(type)) errors.push(`Section ${si + 1}: unknown type "${type || '(missing)'}". Use meaning, match, fill, or answer.`);
      if (!name) errors.push(`Section ${si + 1}: missing the name attribute.`);
      const questions = list(section.question).map((question, qi) => {
        questionCount += 1;
        const label = `Section ${si + 1}, question ${qi + 1}`;
        const q = {
          text: textValue(question.text),
          points: Number(question['@_points']) || 1,
          time: Number(question['@_time']) || 30,
          scored: String(question['@_scored']).toLowerCase() !== 'false',
          options: list(question.option).map((option) => ({
            id: textValue(option['@_id']),
            // fast-xml-parser stores element text in #text when attributes exist.
            text: textValue(typeof option === 'object' ? option['#text'] : option)
          })),
          answer: textValue(question.answer),
          pairs: list(question.pair).map((pair) => ({ left: textValue(pair['@_left']), right: textValue(pair['@_right']) })),
          modelAnswer: textValue(question.modelAnswer),
          image: textValue(question.image),
          audio: textValue(question.audio)
        };
        if (!q.text) errors.push(`${label}: missing <text>.`);
        if (type === 'match' && q.pairs.length < 2) errors.push(`${label}: a match question needs at least 2 <pair> elements.`);
        if (type !== 'match' && q.scored) {
          if (q.options.length < 2 || q.options.length > 4) errors.push(`${label}: scored ${type || 'questions'} need 2 to 4 <option> elements.`);
          if (q.answer && !q.options.some((option) => option.id === q.answer)) errors.push(`${label}: answer "${q.answer}" does not match an option id.`);
          if (!q.answer) errors.push(`${label}: missing <answer>.`);
        }
        if (q.options.some((option) => !option.id || !option.text)) errors.push(`${label}: every <option> needs an id and text.`);
        if (type === 'match' && q.pairs.some((pair) => !pair.left || !pair.right)) errors.push(`${label}: every <pair> needs left and right text.`);
        q.points = q.points > 0 ? q.points : 1;
        q.time = q.time > 0 ? q.time : 30;
        return q;
      });
      return {
        name,
        type,
        wordbox: textValue(section.wordbox),
        passage: textValue(section.passage),
        questions
      };
    })
  };
  if (!questionCount) errors.push('Add at least one <question> to the exam.');
  if (errors.length) {
    const error = new Error('The exam XML has validation errors.');
    error.details = errors;
    throw error;
  }
  return { exam, questionCount };
}

app.post('/upload', upload.single('exam'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose an XML file to upload.' });
  try {
    const { exam, questionCount } = parseExam(req.file.buffer.toString('utf8'));
    const sectionCount = exam.sections.length;
    res.json({ ok: true, title: exam.title, sections: sectionCount, questions: questionCount, exam });
  } catch (error) {
    res.status(400).json({ error: error.message, details: error.details || [] });
  }
});

app.post('/media-upload', zipUpload.single('bundle'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a ZIP file containing image or audio files.' });
  if (!/\.zip$/i.test(req.file.originalname) && req.file.mimetype !== 'application/zip') {
    return res.status(400).json({ error: 'Please upload a ZIP archive.' });
  }
  try {
    const archive = new AdmZip(req.file.buffer);
    let saved = 0;
    for (const entry of archive.getEntries()) {
      if (entry.isDirectory) continue;
      const name = entry.entryName.replace(/\\/g, '/');
      const parts = name.split('/');
      if (name.startsWith('/') || parts.some((part) => part === '..') || !/\.(png|jpe?g|gif|webp|svg|mp3|wav|ogg|m4a|aac)$/i.test(name)) continue;
      const destination = path.resolve(MEDIA_DIR, ...parts);
      if (!destination.startsWith(`${MEDIA_DIR}${path.sep}`)) continue;
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, entry.getData());
      saved += 1;
    }
    res.json({ ok: true, files: saved, message: `${saved} image/audio file(s) added under /media.` });
  } catch {
    res.status(400).json({ error: 'Could not read that ZIP archive.' });
  }
});

app.get('/qr', async (req, res) => {
  const value = String(req.query.text || '').slice(0, 1000);
  if (!value) return res.status(400).send('Missing QR text.');
  try {
    const image = await QRCode.toBuffer(value, { width: 420, margin: 2, errorCorrectionLevel: 'M' });
    res.type('png').send(image);
  } catch { res.status(500).send('Could not create QR code.'); }
});

function roomFor(code) { return rooms.get(String(code || '').toUpperCase()); }
function publicQuestion(room) {
  const section = room.exam.sections[room.sectionIndex];
  const q = section?.questions[room.questionIndex];
  if (!q) return null;
  // Answers are deliberately omitted until the host reveals this question.
  return {
    sectionIndex: room.sectionIndex, sectionName: section.name, sectionType: section.type,
    questionIndex: room.questionIndex, sectionQuestionCount: section.questions.length,
    text: q.text, points: q.points, time: q.time, scored: q.scored,
    options: q.options.map(({ id, text }) => ({ id, text })),
    pairs: q.pairs, wordbox: section.wordbox, passage: section.passage,
    image: q.image, audio: q.audio, revealed: room.revealed,
    rightOptions: room.shuffledRights
  };
}
function standings(room) {
  return [...room.players.values()].map((player) => ({
    name: player.name, total: player.total, sections: { ...player.sections }, answered: Boolean(room.answers[player.key])
  })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ta'));
}
function sendState(room) {
  const state = {
    code: room.code, status: room.status, mode: room.mode,
    question: publicQuestion(room), players: standings(room),
    answerCount: Object.keys(room.answers).length, playerCount: room.players.size,
    timerEnabled: room.timerEnabled, deadline: room.deadline
  };
  io.to(room.code).emit('roomState', state);
}
function stopTimer(room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  room.deadline = null;
}
function reveal(room) {
  if (room.status !== 'playing' || room.revealed) return;
  stopTimer(room);
  room.revealed = true;
  const section = room.exam.sections[room.sectionIndex];
  const q = section.questions[room.questionIndex];
  const results = {};
  for (const [key, submitted] of Object.entries(room.answers)) {
    const player = room.players.get(key);
    if (!player) continue;
    let earned = 0;
    if (q.scored && section.type === 'match') {
      submitted.forEach((right, index) => { if (right === q.pairs[index]?.right) earned += 1; });
      player.sections[section.name] = (player.sections[section.name] || 0) + earned;
      player.total += earned;
    } else if (q.scored && submitted === q.answer) {
      earned = q.points;
      player.sections[section.name] = (player.sections[section.name] || 0) + earned;
      player.total += earned;
    }
    results[key] = { correct: q.scored && (section.type === 'match' ? earned === q.pairs.length : submitted === q.answer), earned };
  }
  room.revealData = {
    answer: q.answer, pairs: q.pairs, modelAnswer: q.modelAnswer,
    scored: q.scored, results, standings: standings(room)
  };
  io.to(room.code).emit('questionReveal', room.revealData);
  sendState(room);
}
function openQuestion(room) {
  const section = room.exam.sections[room.sectionIndex];
  if (!section) { finishRoom(room); return; }
  if (!section.questions[room.questionIndex]) {
    room.sectionIndex += 1;
    room.questionIndex = 0;
    if (!room.exam.sections[room.sectionIndex]) { finishRoom(room); return; }
    return openQuestion(room);
  }
  stopTimer(room);
  room.status = 'playing';
  room.revealed = false;
  room.revealData = null;
  room.answers = {};
  const q = section.questions[room.questionIndex];
  room.shuffledRights = section.type === 'match'
    ? [...new Set(q.pairs.map((pair) => pair.right))].sort(() => Math.random() - 0.5) : [];
  if (room.timerEnabled && q.scored) {
    room.deadline = Date.now() + q.time * 1000;
    room.timer = setTimeout(() => reveal(room), q.time * 1000);
  }
  sendState(room);
}
function finishRoom(room) {
  stopTimer(room);
  room.status = 'finished';
  const results = standings(room).map((player, index) => ({ ...player, rank: index + 1 }));
  io.to(room.code).emit('gameOver', { results, sections: room.exam.sections.map((section) => section.name) });
  sendState(room);
}
function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do { code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join(''); }
  while (rooms.has(code));
  return code;
}

io.on('connection', (socket) => {
  socket.on('createRoom', ({ exam, mode = 'individual', timerEnabled = true } = {}, callback = () => {}) => {
    if (!exam || !Array.isArray(exam.sections) || !exam.sections.length) return callback({ error: 'Upload a valid exam first.' });
    const code = randomCode();
    const room = {
      code, exam, mode: mode === 'team' ? 'team' : 'individual', timerEnabled: Boolean(timerEnabled),
      status: 'lobby', players: new Map(), hostId: socket.id, sectionIndex: 0, questionIndex: 0,
      answers: {}, revealed: false, shuffledRights: [], timer: null, deadline: null
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.role = 'host';
    callback({ code });
    sendState(room);
  });

  socket.on('joinRoom', ({ code, name } = {}, callback = () => {}) => {
    const room = roomFor(code);
    const cleanName = String(name || '').trim().replace(/[<>]/g, '').slice(0, 24);
    if (!room) return callback({ error: 'இந்த அறை கிடைக்கவில்லை. குறியீட்டைச் சரிபார்க்கவும்.' });
    if (!cleanName) return callback({ error: 'உங்கள் பெயரை எழுதுங்கள்.' });
    const key = `${room.mode === 'team' ? 'team' : 'player'}:${cleanName.toLocaleLowerCase()}`;
    let player = room.players.get(key);
    if (!player) {
      player = { key, name: cleanName, total: 0, sections: {}, socketIds: new Set() };
      room.players.set(key, player);
    }
    player.socketIds.add(socket.id);
    socket.join(room.code);
    socket.data.roomCode = room.code;
    socket.data.playerKey = key;
    socket.data.role = 'player';
    callback({
      ok: true, name: player.name, mode: room.mode, status: room.status,
      question: publicQuestion(room), locked: room.answers[key] !== undefined,
      submittedAnswer: room.answers[key],
      reveal: room.revealed ? room.revealData : null
    });
    sendState(room);
    if (room.status === 'playing' || room.status === 'paused') socket.emit('question', publicQuestion(room));
    if (room.status === 'finished') socket.emit('gameOver', { results: standings(room), sections: room.exam.sections.map((section) => section.name) });
  });

  socket.on('startGame', () => {
    const room = roomFor(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.status !== 'lobby') return;
    openQuestion(room);
  });
  socket.on('nextQuestion', () => {
    const room = roomFor(socket.data.roomCode);
    if (!room || socket.data.role !== 'host') return;
    if (!room.revealed && room.status === 'playing') reveal(room);
    room.questionIndex += 1;
    openQuestion(room);
  });
  socket.on('pauseGame', () => {
    const room = roomFor(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.status !== 'playing' || room.revealed) return;
    if (room.timer) {
      room.remainingMs = Math.max(0, room.deadline - Date.now());
      stopTimer(room);
    }
    room.status = 'paused';
    sendState(room);
  });
  socket.on('resumeGame', () => {
    const room = roomFor(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.status !== 'paused') return;
    room.status = 'playing';
    if (room.timerEnabled && room.remainingMs > 0) {
      room.deadline = Date.now() + room.remainingMs;
      room.timer = setTimeout(() => reveal(room), room.remainingMs);
    }
    sendState(room);
  });
  socket.on('skipQuestion', () => {
    const room = roomFor(socket.data.roomCode);
    if (!room || socket.data.role !== 'host') return;
    stopTimer(room);
    room.revealed = true;
    room.revealData = { answer: null, pairs: [], modelAnswer: '', scored: false, skipped: true, results: {}, standings: standings(room) };
    io.to(room.code).emit('questionReveal', room.revealData);
    room.questionIndex += 1;
    openQuestion(room);
  });
  socket.on('revealNow', () => {
    const room = roomFor(socket.data.roomCode);
    if (room && socket.data.role === 'host') reveal(room);
  });
  socket.on('submitAnswer', ({ answer } = {}) => {
    const room = roomFor(socket.data.roomCode);
    const key = socket.data.playerKey;
    if (!room || !key || room.status !== 'playing' || room.revealed || room.answers[key] !== undefined) return;
    const player = room.players.get(key);
    const section = room.exam.sections[room.sectionIndex];
    const q = section?.questions[room.questionIndex];
    if (!player || !q?.scored) return;
    if (section.type === 'match') {
      if (!Array.isArray(answer) || answer.length !== q.pairs.length || answer.some((item) => !q.pairs.some((pair) => pair.right === item))) return;
      room.answers[key] = answer;
    } else {
      if (!q.options.some((option) => option.id === answer)) return;
      room.answers[key] = answer;
    }
    io.to(room.code).emit('answerCount', Object.keys(room.answers).length);
    sendState(room);
    const connectedPlayers = [...room.players.values()].filter((player) => player.socketIds.size > 0).length;
    if (connectedPlayers > 0 && Object.keys(room.answers).length >= connectedPlayers) reveal(room);
  });
  socket.on('disconnect', () => {
    const room = roomFor(socket.data.roomCode);
    if (!room || socket.data.role !== 'player') return;
    const player = room.players.get(socket.data.playerKey);
    if (player) player.socketIds.delete(socket.id);
    // Keep roster and score available for refresh/reconnect.
    sendState(room);
  });
});

app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) return res.status(400).json({ error: 'Upload is too large (maximum 5 MB).' });
  if (error) return res.status(400).json({ error: error.message || 'Request failed.' });
  res.status(500).json({ error: 'Unexpected server error.' });
});

server.listen(PORT, '0.0.0.0', () => console.log(`Tamil exam game is ready at http://localhost:${PORT}`));
