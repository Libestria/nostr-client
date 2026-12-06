import test from 'node:test';
import assert from 'node:assert/strict';
import { nostr_mentions as __m1 } from '../app.js';
const {  mentionQuery, rankProfiles, mentionLabel, expandMentions, fold  } = __m1;
import { nostr_nip19 as __m2 } from '../app.js';
const {  npubEncode  } = __m2;

const pk = (c) => c.repeat(64);
const P = (displayName, name = '', nip05 = '') => ({ displayName, name, nip05 });

test('détection de « @xxx » avant le curseur', () => {
  assert.deepEqual(mentionQuery('Salut @cla', 10), { start: 6, query: 'cla' });
  assert.deepEqual(mentionQuery('@a', 2), { start: 0, query: 'a' });
  assert.deepEqual(mentionQuery('(@ab', 4), { start: 1, query: 'ab' });
  assert.equal(mentionQuery('Salut @', 7), null);               // pas encore de lettre
  assert.equal(mentionQuery('mail@exemple.fr', 15), null);       // un « @ » au milieu d'un mot n'ouvre rien
  assert.equal(mentionQuery('Salut @cla ', 11), null);           // espace tapée : la liste se ferme
  assert.deepEqual(mentionQuery('a @cla puis', 6), { start: 2, query: 'cla' });   // curseur au milieu du texte
});
test('classement : début du nom, début de mot, contenu, NIP-05 ; suivis devant', () => {
  const e = [
    { pk: pk('1'), profile: P('Bitcoin Clara') }, { pk: pk('2'), profile: P('Clara Bitcoin') }, { pk: pk('3'), profile: P('Chlara') },
    { pk: pk('4'), profile: P('Marc', '', 'clara@exemple.fr') }, { pk: pk('5'), profile: P('Éclaire') }, { pk: pk('6'), profile: P('Paul') }, { pk: pk('7'), profile: P('Clara Zed') },
  ];
  const r = rankProfiles(e, 'clara').map((x) => x.pk);
  assert.deepEqual(r, [pk('2'), pk('7'), pk('1'), pk('4')]);              // début de nom > début de mot > NIP-05 ; « Chlara », « Paul » exclus
  assert.deepEqual(rankProfiles(e, 'ecl').map((x) => x.pk), [pk('5')]);   // accents ignorés
  assert.deepEqual(rankProfiles(e, 'clara', new Set([pk('7')])).map((x) => x.pk).slice(0, 2), [pk('7'), pk('2')]);   // à égalité, un compte suivi passe devant
  assert.equal(rankProfiles(e, 'c', new Set(), 2).length, 2);   // limite
  assert.deepEqual(rankProfiles(e, ''), []);
  assert.equal(fold('Éa'), 'ea');
});
test('libellé « @Nom » ; deux comptes de même nom → suffixe', () => {
  const taken = new Map();
  assert.equal(mentionLabel(P('Clara  B'), pk('a'), taken), '@Clara B');
  taken.set('@Clara B', pk('a'));
  assert.equal(mentionLabel(P('Clara B'), pk('a'), taken), '@Clara B');        // même compte : même libellé
  assert.equal(mentionLabel(P('Clara B'), pk('b'), taken), '@Clara B·bbbb');   // autre compte
  assert.match(mentionLabel(null, pk('c'), new Map()), /^@npub1/);             // profil inconnu : identifiant raccourci
});
test('publication : « @Nom » → nostr:npub… ; texte modifié ou partiel laissé tel quel', () => {
  const a = pk('a'), b = pk('b');
  const labels = new Map([['@Clara', a], ['@Clara B', b]]);
  const out = expandMentions('Salut @Clara, et @Clara B ! @ClaraX (@Clara) mail@Clara', labels);
  assert.equal(out, `Salut nostr:${npubEncode(a)}, et nostr:${npubEncode(b)} ! @ClaraX (nostr:${npubEncode(a)}) mail@Clara`);
  assert.equal(expandMentions('rien', labels), 'rien');
  assert.equal(expandMentions('@Clar', labels), '@Clar');
  const sp = new Map([['@a.b+c', a]]);
  assert.equal(expandMentions('x @a.b+c y', sp), `x nostr:${npubEncode(a)} y`);   // caractères spéciaux du nom échappés
});
