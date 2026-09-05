// SPDX-License-Identifier: MIT
/**
 * Regenerate the curated (non-upstream) lists.
 *
 * These change on the order of months, not days, so unlike the disposable
 * blocklist they are hand-maintained here rather than fetched on a schedule.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "data");

const FREE = `gmail.com googlemail.com yahoo.com yahoo.co.uk yahoo.co.jp yahoo.fr yahoo.de yahoo.it yahoo.es yahoo.ca yahoo.com.br yahoo.com.au yahoo.co.in ymail.com rocketmail.com
hotmail.com hotmail.co.uk hotmail.fr hotmail.de hotmail.it hotmail.es outlook.com outlook.it outlook.fr outlook.de outlook.es live.com live.co.uk live.it live.fr live.de live.nl msn.com passport.com
aol.com aim.com icloud.com me.com mac.com
proton.me protonmail.com protonmail.ch pm.me tutanota.com tutanota.de tuta.io tutamail.com keemail.me
zoho.com zohomail.com gmx.com gmx.de gmx.net gmx.at gmx.ch web.de mail.com email.com usa.com consultant.com
yandex.com yandex.ru yandex.by ya.ru mail.ru bk.ru inbox.ru list.ru internet.ru rambler.ru
qq.com foxmail.com 163.com 126.com yeah.net sina.com sina.cn sohu.com aliyun.com naver.com daum.net hanmail.net nate.com
libero.it virgilio.it alice.it tin.it tiscali.it inwind.it iol.it email.it fastwebnet.it teletu.it blu.it
orange.fr wanadoo.fr free.fr laposte.net sfr.fr bbox.fr neuf.fr club-internet.fr
t-online.de freenet.de arcor.de posteo.de mailbox.org
terra.com.br uol.com.br bol.com.br ig.com.br globo.com globomail.com
seznam.cz centrum.cz volny.cz wp.pl o2.pl onet.pl interia.pl gazeta.pl op.pl
abv.bg mail.bg rediffmail.com sify.com indiatimes.com
hushmail.com fastmail.com fastmail.fm runbox.com posteo.net disroot.org riseup.net autistici.org
mynet.com hotmail.com.tr yandex.com.tr sapo.pt clix.pt netcabo.pt`
  .split(/\s+/).filter(Boolean);

const ROLE = `postmaster hostmaster webmaster abuse noc security usenet news uucp ftp www
admin administrator root sysadmin systems operations ops it helpdesk
info information contact contactus enquiries enquiry hello hallo bonjour
support help customerservice customercare service care assistance
sales marketing press media pr partners partnerships business bizdev
billing accounts accounting finance invoice invoices payments payment ar ap
hr jobs careers recruiting recruitment hiring talent people
legal privacy compliance dpo gdpr copyright dmca trademark
noreply no-reply donotreply do-not-reply bounce bounces mailer-daemon mailerdaemon
newsletter subscribe unsubscribe notifications notification alerts alert
office team all everyone staff employees group groups list lists owner
orders order shop store shipping returns refunds
dev devops engineering developers api tech technical qa test testing
mail email inbox feedback survey suggestions register registration signup
ceo cfo cto coo president director manager`
  .split(/\s+/).filter(Boolean);

function emit(file, name, arr, note) {
  const sorted = [...new Set(arr)].sort();
  writeFileSync(join(DATA_DIR, file), `// SPDX-License-Identifier: MIT
// GENERATED FILE -- regenerate with: node scripts/gen-static-lists.mjs
//
// ${note}
// Entries: ${sorted.length}

/** Sorted, newline-delimited. Queried by binary search; see src/lists.ts. */
export const ${name} = \`${sorted.join("\n")}\`;
`);
  console.log(`${file}: ${sorted.length}`);
}

emit("free.ts", "FREE_PROVIDERS", FREE,
  "Free consumer webmail providers. Informational, not a block signal on its own.");
emit("role.ts", "ROLE_ACCOUNTS", ROLE,
  "Role-account local parts (RFC 2142 and common practice): shared mailboxes, not individuals.");
