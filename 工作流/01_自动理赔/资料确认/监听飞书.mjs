// R2：监听 im.message.receive_v1（保持 stdin 打开），把事件打印出来
import { spawn } from 'node:child_process';

const EXE = 'C:\\Users\\qzy\\AppData\\Local\\Programs\\nodejs\\node_modules\\@larksuite\\cli\\bin\\lark-cli.exe';
const child = spawn(EXE, ['event', 'consume', 'im.message.receive_v1', '--as', 'bot', '--timeout', '240s'], {
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
});
child.stdout.on('data', (d) => { process.stdout.write('[OUT] ' + d.toString()); });
child.stderr.on('data', (d) => { process.stdout.write('[ERR] ' + d.toString()); });
child.on('close', (code) => { console.log('closed ' + code); });
setTimeout(() => { try { child.kill(); } catch (e) { /* ignore */ } }, 250000);
