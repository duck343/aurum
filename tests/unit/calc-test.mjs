import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-calc-'));
await build({ entryPoints: [join(root, 'src/shared/calc.ts')], outfile: join(work, 'calc.mjs'), bundle: true, format: 'esm', platform: 'node', logLevel: 'warning' });
const { calculate } = await import(pathToFileURL(join(work, 'calc.mjs')).href);
rmSync(work, { recursive: true, force: true });

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + detail : ''}`);
};
const value = (text) => calculate(text, 'de-DE')?.value;
const text = (text, locale = 'de-DE') => calculate(text, locale)?.text;

check('12*7+3 = 87', value('12*7+3') === 87);
check('Punkt vor Strich', value('2+3*4') === 14);
check('Klammern', value('(2+3)*4') === 20);
check('Komma als Dezimalzeichen', value('1,5*2') === 3);
check('Potenz rechtsassoziativ', value('2^3^2') === 512);
check('Negatives Vorzeichen', value('-3^2') === -9);
check('Prozent', value('200*15%') === 30);
check('Wurzel', value('sqrt(16)+1') === 5);
check('pi', Math.abs(value('2*pi') - 2 * Math.PI) < 1e-12);
check('Gleichheitszeichen vorne', value('=7*6') === 42);
check('Division durch null ergibt nichts', calculate('1/0') === null);
check('Einzelne Zahl ist keine Rechnung', calculate('2026') === null);
check('Suchbegriff mit Bindestrich bleibt Suche', calculate('covid-19') === null);
check('Adresse bleibt Adresse', calculate('localhost:8080') === null && calculate('example.com/a-b') === null);
check('Text bleibt Suche', calculate('wie hoch ist der eiffelturm') === null);
check('Kaputter Ausdruck', calculate('3*(4+') === null);
check('Anzeige deutsch', text('1/4') === '0,25');
check('Anzeige englisch', text('1/4', 'en-US') === '0.25');
check('Grosse Zahl mit Trennzeichen', text('1000*1000') === '1.000.000', text('1000*1000'));
check('km in mi', text('10 km in mi') === '6,2137 mi', text('10 km in mi'));
check('Celsius in Fahrenheit', text('100 c in f') === '212 °F', text('100 c in f'));
check('Fahrenheit in Celsius', Math.abs(value('32 f in c')) < 1e-9);
check('Pfund in kg', text('2 lb in kg') === '0,9072 kg', text('2 lb in kg'));
check('GB in MB mit Rechnung', value('2*1,5 gb in mb') === 3000);
check('Unpassende Einheiten', calculate('5 kg in km') === null);
check('Stunden in Minuten (englisch to)', value('1,5 h to min') === 90);

const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
