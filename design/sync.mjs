// Copia a identidade visual para cada app do repositório.
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
for (const dir of ['../launcher/src/ui', '../server/public']) {
  for (const file of ['base.css', 'hanken-grotesk.woff2', 'hanken-grotesk-LICENSE.txt']) fs.copyFileSync(path.join(here, file), path.join(here, dir, file));
}
fs.cpSync(path.join(here, 'icons'), path.join(here, '../server/icons'), { recursive: true });
