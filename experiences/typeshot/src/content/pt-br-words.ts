import { buildRepertoire } from '../rules/words.js';

/** pt-BR repertoire: each word is written with its syllable separation (`ca-sa`). */
export const PT_BR_SYLLABLES = `
a-mi-go an-dar ba-na-na be-bê be-ber bo-ca bo-la bo-lo bo-ne-ca bo-ne-co
ca-be-lo ca-mi-sa ca-ne-ta ca-sa ca-va-lo co-mer den-te fo-go ga-to jo-go
lu-a ma-ca-co mãe mão mar me-ni-na me-ni-no me-sa mo-to na-dar na-vi-o o-vo
pai pão pa-to pé pe-ru pu-lar ri-o sa-la sa-po sol ur-so u-va va-ca ca-fé
so-fá pi-pa da-do de-do sa-po-ti ja-ca-ré ma-pa ca-ju ta-tu bo-ti-na sa-co
lo-bo fi-ta ga-lo pa-ne-la ca-ne-ca pe-te-ca bu-ra-co te-la ve-la
mo-e-da pi-a-no ca-mi-nho

a-be-lha a-brir á-gua ar-roz ár-vo-re a-vi-ão bol-sa ca-der-no cal-ça
ce-nou-ra cha-péu cha-ve chu-va co-e-lho co-ra-ção cor-rer co-zi-nha dan-ça
dor-mir e-le-fan-te es-co-la fe-char fei-jão flor fo-lha for-mi-ga
ga-li-nha gra-ma ir-mão jar-dim lá-pis la-ran-ja le-ão lei-te li-vro ma-çã
mi-lho mo-chi-la mú-si-ca na-riz nu-vem o-lho pei-xe por-co prai-a pas-sa-ri-nho
par-que quar-to quei-jo ri-sa-da sa-pa-to te-sou-ra ti-gre trem pen-te
cam-po pon-te ven-to ban-co pom-bo bom-bom lim-pe-za tam-bor sa-bão ba-lão
pa-lha-ço ca-ra-col tou-ro ou-ro bei-jo noi-te pei-to fu-tu-ro gui-tar-ra
fo-guei-ra ca-chor-ri-nho

bi-ci-cle-ta bor-bo-le-ta bor-ra-cha bra-ço brin-que-do ca-chor-ro es-tre-la
me-lan-ci-a mon-ta-nha ô-ni-bus pás-sa-ro cro-co-di-lo dra-gão fram-bo-e-sa
pla-ne-ta fo-gue-te te-cla-do grá-fi-co pro-fes-so-ra cri-an-ça a-ba-ca-xi
gi-ras-sol tar-ta-ru-ga cho-co-la-te ca-cho-ei-ra flo-res-ta re-fri-ge-ran-te
li-qui-di-fi-ca-dor tra-ves-sei-ro ge-la-dei-ra as-tro-nau-ta pa-pa-gai-o
pre-gui-ça bri-ga-dei-ro sor-ve-te tri-ân-gu-lo
cam-ba-lho-ta es-que-ci-do

ja-ne-la ca-ma ma-la ba-ta-ta to-ma-te pa-co-te pe-pi-no sa-bo-ne-te ja-bu-ti
pi-ru-li-to co-ru-ja ga-ve-ta pi-ja-ma a-ma-re-lo bo-né di-a ti-a ru-a vo-ar
po-e-ta ca-no-a pi-a ti-o boi rei céu chão

pra-to pre-to bran-co cra-vo gri-lo blu-sa cla-ro flau-ta fru-ta glo-bo pla-ca
pri-mo tri-go tro-féu co-bra ca-bra pa-la-vra cli-ma bro-ca fla-min-go
fi-lho ve-lho a-ra-nha ma-nhã u-nha chi-ne-lo chu-pe-ta bi-lhe-te o-re-lha
co-lher ga-lho pa-lha ni-nho so-nho ba-nho li-nha ra-i-nha chá cho-ca-lho
bo-la-cha es-pe-lho ter-ra gar-ra-fa cor-ri-da mas-sa tos-se pês-se-go
car-ro-ça ser-ro-te fer-ro mor-ro vas-sou-ra pas-sei-o que-ri-do a-qui
es-qui-lo man-guei-ra pe-que-no mos-qui-to á-gui-a man-ga pin-tu-ra
bom-bei-ro sam-ba mun-do fun-do can-tar pen-sar tam-pa pom-ba jun-to gen-te
len-ço on-ça ban-dei-ra in-se-to an-jo on-da men-ti-ra ir-mã a-vó a-vô
li-mão me-lão fo-gão por-tão bo-tão tu-ba-rão pi-ão ma-mãe pa-pai sa-ú-de
ba-ú pa-ís ra-iz ci-ú-me sa-í-da mé-di-co pá-gi-na má-gi-co tê-nis vô-lei
xí-ca-ra ó-cu-los bú-fa-lo ca-be-ça la-ço po-ço pe-da-ço pa-ço-ca
cal-ça-da co-me-ço bis-coi-to cai-xa cou-ve lou-sa mei-a noi-va dei-tar
au-la sau-da-de ba-lei-a la-gar-ta jo-a-ni-nha mo-ran-go ga-fa-nho-to

hi-po-pó-ta-mo he-li-cóp-te-ro ma-te-má-ti-ca com-pu-ta-dor te-le-vi-são
di-nos-sau-ro ca-mun-don-go gua-ra-ná pre-sen-te prín-ci-pe prin-ce-sa
cla-ri-ne-te bi-bli-o-te-ca tri-ci-clo ma-ra-cu-já chu-vei-ro ba-lan-ço
bri-lhan-te en-gra-ça-do lâm-pa-da re-lâm-pa-go a-çú-car cam-pa-i-nha
ca-mi-nhão al-go-dão ca-pi-tão pás-co-a que-bra-ca-be-ça
`;

export const PT_BR_REPERTOIRE = buildRepertoire(PT_BR_SYLLABLES);

export type DeadKey = '´' | '`' | '~' | '^';

/** ABNT2 layout without Shift: the three accent keys used by the repertoire are visible. */
export const PT_BR_KEYBOARD = {
  rows: [
    { keys: 'qwertyuiop´', indent: 0 },
    { keys: 'asdfghjklç~', indent: 0.35 },
    { keys: 'zxcvbnm^', indent: 1.1 },
  ],
  deadKeys: {
    '´': { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú' },
    '`': { a: 'à' },
    '~': { a: 'ã', o: 'õ' },
    '^': { a: 'â', e: 'ê', o: 'ô' },
  } as Record<DeadKey, Record<string, string>>,
};

/** Joins a dead key and a letter. A letter that does not take that accent comes out plain. */
export function compose(dead: DeadKey | null, letter: string): string {
  return (dead && PT_BR_KEYBOARD.deadKeys[dead][letter]) || letter;
}
