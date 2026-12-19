'use strict';

const socket = io();
const $ = (id) => document.getElementById(id);
let exam = null;
let roomCode = null;
let currentState = null;
let revealInfo = null;
let lastSection = -1;
let timerInterval = null;

socket.on('connect', () => { $('connectionStatus').textContent = 'சேவையகம் இணைக்கப்பட்டது'; });
socket.on('disconnect', () => { $('connectionStatus').textContent = 'இணைப்பு துண்டிக்கப்பட்டது'; });

$('uploadForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = $('examFile').files[0];
  if (!file) return;
  const form = new FormData();
  form.append('exam', file);
  $('uploadMessage').innerHTML = '';
  $('examSummary').classList.add('hidden');
  $('roomOptions').classList.add('hidden');
  const submitButton = event.submitter;
  submitButton.disabled = true;
  submitButton.textContent = 'சரிபார்க்கிறது…';
  try {
    const response = await fetch('/upload', { method: 'POST', body: form });
    const data = await response.json();
    if (!response.ok) throw new Error([data.error, ...(data.details || [])].join('\n'));
    exam = data.exam;
    $('examSummary').classList.remove('hidden');
    $('examSummary').innerHTML = `<div class="feedback-box">✅ ${escapeHtml(data.title)}<br><small>${data.sections} பகுதிகள் · ${data.questions} வினாக்கள்</small></div>`;
    $('roomOptions').classList.remove('hidden');
  } catch (error) {
    $('uploadMessage').innerHTML = `<div class="message">${escapeHtml(error.message).replaceAll('\n', '<br>')}</div>`;
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = '📄 வினாத்தாளை ஏற்று';
  }
});

$('mediaUploadForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = $('mediaFile').files[0];
  if (!file) return;
  const button = event.submitter;
  const form = new FormData();
  form.append('bundle', file);
  button.disabled = true;
  try {
    const response = await fetch('/media-upload', { method: 'POST', body: form });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'பதிவேற்றம் தோல்வியடைந்தது.');
    $('uploadMessage').innerHTML = `<div class="message success">✅ ${escapeHtml(data.message)}</div>`;
  } catch (error) {
    $('uploadMessage').innerHTML = `<div class="message">${escapeHtml(error.message)}</div>`;
  } finally { button.disabled = false; }
});

$('createRoomBtn').addEventListener('click', () => {
  if (!exam) return;
  socket.emit('createRoom', { exam, mode: $('playMode').value, timerEnabled: $('timerToggle').checked }, (result) => {
    if (result.error) { $('uploadMessage').innerHTML = `<div class="message">${escapeHtml(result.error)}</div>`; return; }
    roomCode = result.code;
    $('roomCode').textContent = roomCode;
    const joinLink = `${location.origin}/play.html?room=${encodeURIComponent(roomCode)}`;
    $('joinUrl').textContent = joinLink;
    $('qrImage').src = `/qr?text=${encodeURIComponent(joinLink)}`;
    $('setupPanel').classList.add('hidden');
    $('gameArea').classList.remove('hidden');
  });
});

socket.on('roomState', (state) => {
  if (roomCode && state.code !== roomCode) return;
  currentState = state;
  renderRoster(state.players || []);
  renderControls(state);
  $('answerCounter').textContent = `பதில்கள்: ${state.answerCount || 0} / ${state.playerCount || 0}`;
  if (state.question) renderQuestion(state);
  renderScores(state.players || []);
  updateTimer();
});
socket.on('questionReveal', (info) => { revealInfo = info; if (currentState) renderQuestion(currentState); });
socket.on('gameOver', ({ results, sections }) => { renderFinal(results || [], sections || []); });

function renderRoster(players) {
  $('playerCount').textContent = `(${players.length})`;
  $('playerList').innerHTML = players.length
    ? players.map((player) => `<li>${escapeHtml(player.name)}</li>`).join('')
    : '<li class="empty-state" style="grid-column:1/-1">குழந்தைகள் சேரும் வரை காத்திருக்கிறோம்…</li>';
}
function renderControls(state) {
  const controls = $('hostControls');
  if (!state.question) {
    controls.innerHTML = `<button class="btn green" id="startButton" ${state.status !== 'lobby' ? 'disabled' : ''}>▶ விளையாட்டைத் தொடங்கு</button>`;
  } else if (state.status === 'finished') {
    controls.innerHTML = '<span class="status-pill">விளையாட்டு முடிந்தது</span>';
  } else if (state.question.revealed) {
    controls.innerHTML = '<button class="btn green" id="nextButton">அடுத்த வினா →</button>';
  } else {
    controls.innerHTML = `<button class="btn orange" id="revealButton">👀 விடையைக் காட்டு</button><button class="btn secondary" id="pauseButton">${state.status === 'paused' ? '▶ தொடரவும்' : '⏸ இடைநிறுத்து'}</button><button class="btn red" id="skipButton">தவிர் ↷</button>`;
  }
  $('startButton')?.addEventListener('click', () => socket.emit('startGame'));
  $('nextButton')?.addEventListener('click', () => { revealInfo = null; socket.emit('nextQuestion'); });
  $('revealButton')?.addEventListener('click', () => socket.emit('revealNow'));
  $('pauseButton')?.addEventListener('click', () => socket.emit(state.status === 'paused' ? 'resumeGame' : 'pauseGame'));
  $('skipButton')?.addEventListener('click', () => { revealInfo = null; socket.emit('skipQuestion'); });
}
function renderQuestion(state) {
  const q = state.question;
  if (!q) return;
  const stage = $('stage');
  const sectionChanged = state.sectionIndex !== lastSection;
  lastSection = state.sectionIndex;
  const sectionBanner = `<div class="section-banner">பகுதி ${state.sectionIndex + 1} · ${escapeHtml(q.sectionName)}</div>`;
  const introNotice = sectionChanged ? `<div class="feedback-box" style="margin-bottom:14px">புதிய பகுதி தொடங்குகிறது! கவனமாக விளையாடுவோம் 🌟</div>` : '';
  const progress = `<div class="help">வினா ${q.questionIndex + 1} / ${countQuestionsInSection(q.sectionIndex)}</div>`;
  const context = q.passage ? `<div class="context-box"><strong>📖 படித்துப் பார்</strong><br>${escapeHtml(q.passage)}</div>` : q.wordbox ? `<div class="context-box"><strong>சொற்கள்:</strong> ${escapeHtml(q.wordbox)}</div>` : '';
  const image = q.image ? `<img src="${mediaUrl(q.image)}" alt="வினாவுக்கான படம்" style="max-width:min(100%,480px);max-height:300px;object-fit:contain;border-radius:16px;margin-bottom:12px">` : '';
  const audio = q.audio ? `<audio id="questionAudio" src="${mediaUrl(q.audio)}"></audio>` : '';
  const replay = q.audio ? '<button class="btn secondary small" id="replayAudio">🔊 ஒலியை மீண்டும் கேள்</button>' : '';
  const reveal = state.question.revealed && revealInfo;
  let content = '';
  if (q.sectionType === 'match') {
    const left = q.pairs.map((pair, index) => `<div class="match-row ${reveal && revealInfo.pairs?.[index]?.right === pair.right ? 'correct' : ''}"><span class="num">${index + 1}</span>${escapeHtml(pair.left)}</div>`).join('');
    const rights = (q.rightOptions || []).map((right, index) => `<div class="match-row ${reveal ? 'correct' : ''}"><span class="letter">${String.fromCharCode(65 + index)}</span>${escapeHtml(right)}</div>`).join('');
    content = `<div class="match-board"><div><h3>இணைக்க வேண்டியவை</h3>${left}</div><div><h3>பொருத்தமானவை</h3>${rights}</div></div>`;
  } else {
    content = `<div class="option-grid">${q.options.map((option) => `<div class="option-card ${reveal && option.id === revealInfo.answer ? 'correct' : ''}"><span class="option-id">${escapeHtml(option.id)}</span><span>${escapeHtml(option.text)}</span></div>`).join('')}</div>`;
  }
  const revealBox = reveal ? `<div class="feedback-box" style="margin-top:18px">${revealInfo.skipped ? 'இந்த வினா தவிர்க்கப்பட்டது.' : revealInfo.scored ? `சரியான விடை: ${escapeHtml(q.sectionType === 'match' ? 'பொருத்தங்கள் மேலே காண்பிக்கப்பட்டுள்ளன' : (q.options.find((item) => item.id === revealInfo.answer)?.text || ''))} 🌟` : 'இது வாய்மொழி / எழுதிப் பயிற்சி செய்யும் வினா.'}${revealInfo.modelAnswer ? `<br><span style="font-weight:500">${escapeHtml(revealInfo.modelAnswer)}</span>` : ''}</div>` : '';
  stage.innerHTML = `${sectionBanner}${introNotice}${progress}${context}${image}<h2 class="question-text">${escapeHtml(q.text)}</h2>${content}${revealBox}${audio}<div style="margin-top:10px">${replay}</div>`;
  $('replayAudio')?.addEventListener('click', () => { const player = $('questionAudio'); if (player) { player.currentTime = 0; player.play().catch(() => {}); } });
}
function countQuestionsInSection(index) { return currentState?.question?.sectionQuestionCount || 0; }
function renderScores(players) {
  if (!players.length) return;
  const sectionNames = Object.keys(players[0].sections || {});
  $('resultsContent').innerHTML = `<table class="result-table"><thead><tr><th>இடம்</th><th>பெயர்</th>${sectionNames.map((name) => `<th>${escapeHtml(name)}</th>`).join('')}<th>மொத்தம்</th></tr></thead><tbody>${players.map((player, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(player.name)}</td>${sectionNames.map((name) => `<td>${player.sections?.[name] || 0}</td>`).join('')}<td><strong>${player.total}</strong></td></tr>`).join('')}</tbody></table>`;
}
function renderFinal(results, sections) {
  $('stage').innerHTML = `<div class="podium">🎉 அருமை! அனைவரும் நன்றாக விளையாடினீர்கள்! 🎉</div><div class="stars">⭐⭐⭐</div><h2 class="question-text" style="text-align:center">விளையாட்டு முடிந்தது!</h2><p class="help" style="text-align:center">முயற்சி செய்த ஒவ்வொருவருக்கும் பாராட்டுகள் 🌈</p>`;
  $('hostControls').innerHTML = '<span class="status-pill">இறுதி மதிப்பெண்கள்</span>';
  if (results.length) {
    $('resultsContent').innerHTML = `<table class="result-table"><thead><tr><th>இடம்</th><th>பெயர்</th>${sections.map((name) => `<th>${escapeHtml(name)}</th>`).join('')}<th>மொத்தம்</th></tr></thead><tbody>${results.map((player) => `<tr><td>${player.rank <= 3 ? ['🥇','🥈','🥉'][player.rank - 1] : player.rank}</td><td>${escapeHtml(player.name)}</td>${sections.map((name) => `<td>${player.sections?.[name] || 0}</td>`).join('')}<td><strong>${player.total}</strong></td></tr>`).join('')}</tbody></table>`;
  }
}
function updateTimer() {
  clearInterval(timerInterval);
  const state = currentState;
  const q = state?.question;
  const enabled = state?.timerEnabled && q?.scored && state.status === 'playing' && !q.revealed && state.deadline;
  $('timerTrack').classList.toggle('hidden', !state?.timerEnabled || !q?.scored);
  if (!enabled) { $('timerLabel').textContent = state?.status === 'paused' ? 'இடைநிறுத்தப்பட்டது' : ''; $('timerFill').style.width = '100%'; return; }
  const update = () => {
    const remaining = Math.max(0, state.deadline - Date.now());
    const total = q.time * 1000;
    $('timerFill').style.width = `${Math.max(0, remaining / total * 100)}%`;
    $('timerLabel').textContent = `மீதமுள்ள நேரம்: ${Math.ceil(remaining / 1000)} வினாடிகள்`;
  };
  update(); timerInterval = setInterval(update, 250);
}
function mediaUrl(value) {
  const clean = String(value).replace(/^\/+/, '');
  return clean.startsWith('media/') ? `/${clean}` : `/${clean}`;
}
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
