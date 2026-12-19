'use strict';

const socket = io();
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let roomCode = params.get('room') || '';
let playerName = '';
let currentQuestion = null;
let currentState = null;
let submittedAnswer;
let locked = false;
let revealed = false;
let lastReveal = null;

$('roomInput').value = roomCode.toUpperCase().slice(0, 4);
$('roomInput').addEventListener('input', (event) => { event.target.value = event.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); });
$('joinForm').addEventListener('submit', (event) => {
  event.preventDefault();
  roomCode = $('roomInput').value.trim().toUpperCase();
  playerName = $('nameInput').value.trim();
  $('joinError').innerHTML = '';
  socket.emit('joinRoom', { code: roomCode, name: playerName }, (result) => {
    if (!result.ok) { $('joinError').innerHTML = `<div class="message">${escapeHtml(result.error || 'மீண்டும் முயற்சி செய்யுங்கள்.')}</div>`; return; }
    playerName = result.name;
    $('joinCard').classList.add('hidden');
    $('phoneStatus').textContent = result.mode === 'team' ? `குழு: ${playerName}` : `வணக்கம், ${playerName}!`;
    $('playCard').classList.remove('hidden');
    if (result.status === 'lobby') showWaiting();
    else if (result.status === 'paused') showPaused();
    else if (result.question) {
      currentQuestion = result.question;
      locked = result.locked;
      submittedAnswer = result.submittedAnswer;
      if (result.reveal) { lastReveal = result.reveal; revealed = true; }
      renderQuestion(result.question);
    }
  });
});
socket.on('connect', () => { if ($('phoneStatus')) $('phoneStatus').textContent = playerName ? `வணக்கம், ${playerName}!` : 'விளையாட்டில் சேருங்கள்'; });
socket.on('roomState', (state) => {
  if (state.code !== roomCode) return;
  currentState = state;
  if (!playerName || $('joinCard').classList.contains('hidden') === false) return;
  if (state.status === 'lobby') showWaiting();
  else if (state.status === 'paused') showPaused();
  else if (state.question) renderQuestion(state.question);
});
socket.on('answerCount', () => {});
socket.on('questionReveal', (info) => { lastReveal = info; revealed = true; if (currentQuestion) renderQuestion(currentQuestion); });
socket.on('gameOver', ({ results, sections }) => renderFinal(results || [], sections || []));

function showWaiting() {
  $('playCard').innerHTML = `<div style="text-align:center"><div class="stars">🌟</div><h2>நல்லது, ${escapeHtml(playerName)}!</h2><p class="help" style="font-size:17px">ஆசிரியர் விளையாட்டைத் தொடங்கும் வரை காத்திருங்கள்.</p><div class="room-code" style="font-size:36px">${escapeHtml(roomCode)}</div></div>`;
}
function showPaused() {
  $('playCard').innerHTML = `<div style="text-align:center"><div class="stars">⏸️</div><h2>சிறிய இடைவேளை!</h2><p class="help">ஆசிரியர் மீண்டும் தொடங்கும் வரை காத்திருங்கள்.</p></div>`;
}
function renderQuestion(question) {
  const changed = !currentQuestion || currentQuestion.questionIndex !== question.questionIndex || currentQuestion.sectionIndex !== question.sectionIndex;
  if (changed) { locked = false; submittedAnswer = undefined; revealed = false; lastReveal = null; }
  currentQuestion = question;
  const isRevealed = question.revealed || revealed;
  const header = `<div class="status-pill">பகுதி ${question.sectionIndex + 1} · ${escapeHtml(question.sectionName)}</div>`;
  const context = question.passage ? `<div class="context-box"><strong>📖 படித்துப் பார்</strong><br>${escapeHtml(question.passage)}</div>` : question.wordbox ? `<div class="context-box"><strong>சொற்கள்:</strong> ${escapeHtml(question.wordbox)}</div>` : '';
  const image = question.image ? `<img src="${mediaUrl(question.image)}" alt="படம்" style="max-width:100%;max-height:230px;display:block;margin:10px auto;border-radius:14px">` : '';
  let response = '';
  if (!question.scored) {
    response = `<div class="empty-state" style="margin-top:16px">இது ஆசிரியருடன் வாய்மொழியாக அல்லது எழுதிப் பயிற்சி செய்யும் வினா ✏️</div>`;
  } else if (isRevealed) {
    const correct = checkCorrect(question, lastReveal);
    const correctText = question.sectionType === 'match'
      ? question.pairs.map((pair, index) => `${index + 1}. ${escapeHtml(pair.left)} — ${escapeHtml(pair.right)}`).join('<br>')
      : escapeHtml(question.options.find((option) => option.id === lastReveal?.answer)?.text || '');
    response = `<div class="feedback-box" style="margin-top:17px;text-align:center;background:${!question.scored || correct ? '#e9fbf3' : '#fff4df'};color:${!question.scored || correct ? '#176849' : '#8a6122'}"><div style="font-size:25px">${!question.scored ? 'நல்ல முயற்சி! 🌟' : correct ? 'சரி! 🌟' : 'மீண்டும் முயற்சி செய்!'}</div><div style="font-size:16px;margin-top:8px">சரியான விடை: ${correctText}</div>${lastReveal?.modelAnswer ? `<div style="font-size:15px;font-weight:500;margin-top:7px">${escapeHtml(lastReveal.modelAnswer)}</div>` : ''}</div>`;
  } else if (locked) {
    response = '<div class="lock-message" style="margin-top:16px">பதில் பதிவு செய்யப்பட்டது ✅<br><small style="font-size:15px;font-weight:500">விடையைப் பார்க்கக் காத்திருங்கள்</small></div>';
  } else if (question.sectionType === 'match') {
    response = `<div id="matchRows">${question.pairs.map((pair, index) => `<label class="match-input-row"><strong>${index + 1}. ${escapeHtml(pair.left)}</strong><select class="select match-select" data-index="${index}"><option value="">ஒரு விடையைத் தேர்ந்தெடு</option>${(question.rightOptions || []).map((right, rightIndex) => `<option value="${escapeHtml(right)}">${String.fromCharCode(65 + rightIndex)} · ${escapeHtml(right)}</option>`).join('')}</select></label>`).join('')}</div><button class="btn green" id="matchSubmit" style="width:100%;min-height:58px;font-size:20px;margin-top:10px">பொருத்தங்களைச் சமர்ப்பி ✓</button>`;
  } else {
    response = `<div class="phone-options">${question.options.map((option) => `<button class="phone-option" data-answer="${escapeHtml(option.id)}"><span style="display:block;font-size:15px;opacity:.8">${escapeHtml(option.id)}</span>${escapeHtml(option.text)}</button>`).join('')}</div>`;
  }
  $('playCard').innerHTML = `${header}${context}${image}<h2 style="font-size:clamp(23px,6vw,32px);line-height:1.55;margin-top:18px">${escapeHtml(question.text)}</h2>${response}`;
  $('playCard').querySelectorAll('[data-answer]').forEach((button) => button.addEventListener('click', () => submit(button.dataset.answer)));
  $('matchSubmit')?.addEventListener('click', submitMatch);
}
function submit(answer) {
  if (locked || revealed) return;
  locked = true;
  submittedAnswer = answer;
  socket.emit('submitAnswer', { answer });
  renderQuestion(currentQuestion);
}
function submitMatch() {
  if (locked || revealed) return;
  const selects = [...$('playCard').querySelectorAll('.match-select')];
  if (selects.some((select) => !select.value)) {
    const old = $('matchWarning');
    old?.remove();
    $('matchRows').insertAdjacentHTML('beforeend', '<div class="message" id="matchWarning">ஒவ்வொரு வரியிலும் ஒரு பொருத்தத்தைத் தேர்ந்தெடுக்கவும்.</div>');
    return;
  }
  submittedAnswer = selects.map((select) => select.value);
  locked = true;
  socket.emit('submitAnswer', { answer: submittedAnswer });
  renderQuestion(currentQuestion);
}
function checkCorrect(question, reveal) {
  if (!question.scored || !reveal || reveal.skipped) return false;
  if (question.sectionType === 'match') return Array.isArray(submittedAnswer) && submittedAnswer.every((item, index) => item === reveal.pairs?.[index]?.right);
  return submittedAnswer === reveal.answer;
}
function renderFinal(results, sections) {
  const mine = results.find((result) => result.name.toLocaleLowerCase() === playerName.toLocaleLowerCase());
  const total = mine?.total || 0;
  const sectionScores = sections.map((section) => `<div class="match-input-row"><strong>${escapeHtml(section)}</strong><span>${mine?.sections?.[section] || 0} மதிப்பெண்கள்</span></div>`).join('');
  $('playCard').innerHTML = `<div style="text-align:center"><div class="stars">${total > 0 ? '⭐⭐⭐' : '🌟🌟🌟'}</div><h2>அருமையாக விளையாடினாய், ${escapeHtml(playerName)}!</h2><div class="score-big">${total}</div><div class="help">மொத்த மதிப்பெண்கள்</div><div style="margin-top:18px;text-align:start">${sectionScores}</div><div class="feedback-box" style="margin-top:16px;text-align:center">உன் முயற்சிக்கு வாழ்த்துகள்! 🎉</div></div>`;
  $('phoneStatus').textContent = 'விளையாட்டு முடிந்தது';
}
function mediaUrl(value) { const clean = String(value).replace(/^\/+/, ''); return `/${clean}`; }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
