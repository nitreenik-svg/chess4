// node tests/engine.test.js
const E = require('../engine.js');
let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); };
const empty = (mode) => { const s = E.newGame({ mode }); s.board.fill(null); return s; };
const put = (s, x, y, c, t, m) => { s.board[y * 14 + x] = { c, t, m: !!m }; };

// 1. Стартовая позиция
let s = E.newGame();
ok(s.board.filter(Boolean).length === 64, '64 фигуры на старте');
ok(E.at(s, 7, 0).t === 'K' && E.at(s, 7, 0).c === 'red', 'красный король на h1');
ok(E.at(s, 0, 6).t === 'K' && E.at(s, 0, 6).c === 'blue', 'синий король слева');
ok(E.at(s, 6, 13).t === 'K' && E.at(s, 13, 7).t === 'K', 'жёлтый и зелёный короли');
ok(E.legalMoves(s, 'red').length === 20, 'у красных 20 ходов на старте: ' + E.legalMoves(s, 'red').length);
for (const c of E.COLORS) ok(E.legalMoves(s, c).length === 20, c + ': 20 ходов');
ok(!E.onBoard(0, 0) && !E.onBoard(2, 11) && E.onBoard(3, 0) && E.onBoard(0, 3), 'углы вырезаны');

// 2. Очерёдность и ход чужой фигурой
s = E.play(s, 'red', { fx: 7, fy: 1, tx: 7, ty: 3 });
ok(s.turn === 1, 'после красных ходят синие');
let threw = false; try { E.play(s, 'red', { fx: 6, fy: 1, tx: 6, ty: 2 }); } catch (e) { threw = true; }
ok(threw, 'нельзя ходить не в свою очередь');
s = E.play(s, 'blue', { fx: 1, fy: 7, tx: 3, ty: 7 });
s = E.play(s, 'yellow', { fx: 6, fy: 12, tx: 6, ty: 10 });
ok(E.legalMovesFrom(s, 12, 6).length === 0, 'зелёная пешка связана красным ферзём по диагонали');
s = E.play(s, 'green', { fx: 12, fy: 9, tx: 10, ty: 9 });
ok(s.turn === 0 && s.history.length === 4, 'полный круг ходов');

// 3. Превращение на 8-й горизонтали
s = empty(); put(s, 7, 0, 'red', 'K'); put(s, 0, 6, 'blue', 'K'); put(s, 6, 13, 'yellow', 'K'); put(s, 13, 7, 'green', 'K');
put(s, 4, 6, 'red', 'P', true);
s = E.play(s, 'red', { fx: 4, fy: 6, tx: 4, ty: 7 });
ok(E.at(s, 4, 7).t === 'Q', 'красная пешка стала ферзём на y=7');

// 4. Рокировка красных в обе стороны
s = E.newGame(); for (const x of [4, 5, 6, 8, 9]) s.board[x] = null;
const kmoves = E.legalMovesFrom(s, 7, 0).map(m => m.tx);
ok(kmoves.includes(9) && kmoves.includes(5), 'обе рокировки доступны: ' + kmoves);
s = E.play(s, 'red', { fx: 7, fy: 0, tx: 9, ty: 0 });
ok(E.at(s, 9, 0).t === 'K' && E.at(s, 8, 0).t === 'R' && !E.at(s, 10, 0), 'короткая рокировка ставит ладью');

// 5. Нельзя оставить своего короля под шахом
s = empty(); put(s, 7, 0, 'red', 'K'); put(s, 7, 1, 'red', 'B'); put(s, 7, 8, 'yellow', 'R');
put(s, 0, 6, 'blue', 'K'); put(s, 6, 13, 'yellow', 'K'); put(s, 13, 7, 'green', 'K');
ok(E.legalMovesFrom(s, 7, 1).length === 0, 'связанный слон не ходит');

// 6. Мат выбывает игрока, фигуры становятся серыми
s = empty();
put(s, 3, 0, 'red', 'K'); put(s, 3, 1, 'red', 'P'); put(s, 4, 1, 'red', 'P'); put(s, 5, 9, 'red', 'P', true);
put(s, 0, 6, 'blue', 'K'); put(s, 13, 7, 'green', 'K'); put(s, 6, 13, 'yellow', 'K');
put(s, 10, 12, 'yellow', 'R');   // жёлтая ладья
s.turn = 2; // ход жёлтых
s = E.play(s, 'yellow', { fx: 10, fy: 12, tx: 10, ty: 0 }); // ладья на 1-ю горизонталь — мат красным
// очередь: зелёные. Красные получат мат только когда дойдёт их ход
ok(s.alive.red, 'красные живы, пока не их ход');
s = E.play(s, 'green', { fx: 13, fy: 7, tx: 12, ty: 7 });
ok(!s.alive.red && s.out.red === 'мат', 'красным мат при наступлении их хода');
ok(E.at(s, 3, 1).c === 'dead' && !E.at(s, 3, 0), 'фигуры красных серые, король убран');
ok(E.COLORS[s.turn] === 'blue', 'ход перешёл к синим');

// 7. Взятие короля (шах от другого игрока) и победа последнего
s = empty();
put(s, 7, 0, 'red', 'K'); put(s, 0, 6, 'blue', 'K'); put(s, 13, 7, 'green', 'K'); put(s, 6, 13, 'yellow', 'K');
put(s, 7, 5, 'blue', 'R'); // синяя ладья бьёт красного короля по вертикали
s.alive.yellow = false; s.alive.green = false; s.board[13 * 14 + 6] = null; s.board[7 * 14 + 13] = null;
s.turn = 1;
s = E.play(s, 'blue', { fx: 7, fy: 5, tx: 7, ty: 0 });
ok(s.winner === 'blue', 'взятие короля → победа синих: ' + s.winner);

// 8. Командный режим: нельзя бить союзника
s = empty('teams');
put(s, 7, 0, 'red', 'K'); put(s, 0, 6, 'blue', 'K'); put(s, 13, 7, 'green', 'K'); put(s, 6, 13, 'yellow', 'K');
put(s, 5, 5, 'red', 'R'); put(s, 5, 8, 'yellow', 'P'); put(s, 8, 5, 'blue', 'P');
const rt = E.legalMovesFrom(s, 5, 5).map(m => m.tx + ',' + m.ty);
ok(!rt.includes('5,8') && rt.includes('8,5'), 'союзника не бьём, противника бьём');

// 9. Сдача
s = E.newGame();
s = E.resign(s, 'red');
ok(!s.alive.red && E.COLORS[s.turn] === 'blue', 'сдача передаёт ход');

// 10. Случайная партия до конца без исключений
for (let g = 0; g < 30; g++) {
  let st = E.newGame({ mode: g % 3 === 0 ? 'teams' : 'ffa' }), n = 0;
  while (!st.winner && n < 600) {
    const c = E.COLORS[st.turn], mv = E.legalMoves(st, c);
    const m = mv[(Math.random() * mv.length) | 0];
    st = E.play(st, c, m); n++;
  }
  if (g === 0 || st.winner) {} 
  if (n >= 600 && !st.winner) { /* ничья по длине допустима */ }
}
ok(true, '30 случайных партий сыграны без ошибок');
console.log(fails ? fails + ' FAILED' : 'ALL OK');
process.exit(fails ? 1 : 0);
