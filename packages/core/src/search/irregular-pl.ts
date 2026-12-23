/**
 * Polska odmiana, której nie da się sprowadzić do rdzenia regułą: ruchome „e” (sen – snu,
 * dzień – dnia), wymiana samogłosek (świat – świecie, mąż – męża) i formy uzupełniające
 * (oko – oczy). Każdy wiersz to słowo podstawowe i jego formy, które mają trafić do tego samego
 * rdzenia. To celowo krótka lista najczęstszych słów; resztę załatwiają reguły w `tokens.ts`.
 *
 * Rdzeń całego wiersza bierze się z pierwszego słowa. Zwykle to forma podstawowa; przy „mieć” jest
 * nią „miał”, bo to z nim reguły łączą resztę czasu przeszłego (miała, miały), a sam bezokolicznik
 * nie. Przy „dąć” jest nią „dmie”: bezokolicznik i „dął” wpisane bez polskich znaków to „dać” i „dal”,
 * więc własny rdzeń trzyma tę odmianę z dala od „dał” i „dali”.
 *
 * Krótkie czasowniki (rwać, słać, giąć) stoją tu, bo ich czas teraźniejszy zostawia po zdjęciu
 * końcówki dwie litery, a to początek słowa, nie rdzeń. „Mieli” jest też formą „mleć”; trafia do
 * „mieć” razem z „mieliby”, bo „oni mieli” pisze się nieporównanie częściej.
 *
 * Formy liczą się też wpisane bez polskich znaków („snie” to „śnie”). Po kresce stoją te, których
 * taki zapis jest innym słowem (rąk – rak, świąt – świat, zęby – żeby) albo skrótem, który w tekście
 * po polsku trafia się częściej niż sama forma (ssę – SSE, dmą – DMA, rwę – RWE): one muszą mieć swoje znaki.
 */
export const IRREGULAR_PL = `
sen: snu sny snem śnie snów snom snami snach
dzień: dnia dniu dniem dni dnie dniom dniami dniach
tydzień: tygodnia tygodniu tygodniem tygodnie tygodni tygodniom tygodniami tygodniach
pies: psa psu psem psie psy psów psom psami psach
ojciec: ojca ojcu ojcem ojcze ojcowie ojców ojcom ojcami ojcach
ogień: ognia ogniu ogniem ognie ogni ogniom ogniami ogniach
wieś: wsi wsią wsie wsiom wsiami wsiach
lew: lwa lwu lwem lwie lwy lwów lwom lwami lwach
łeb: łba łbie łbem łby łbów
uczeń: ucznia uczniu uczniem uczniowie uczniów uczniom uczniami uczniach
stopień: stopnia stopniu stopniem stopnie stopni stopniom stopniami stopniach
styczeń: stycznia styczniu styczniem
marzec: marca marcu marcem
kwiecień: kwietnia kwietniu kwietniem
sierpień: sierpnia sierpniu sierpniem
wrzesień: września wrześniu wrześniem
grudzień: grudnia grudniu grudniem
świat: świecie
miasto: mieście
las: lesie
lato: lecie
ciało: ciele
kościół: kościele
anioł: aniele aniołowie
wiara: wierze
gwiazda: gwieździe
obiad: obiedzie
sąsiad: sąsiedzie sąsiedzi
kwiat: kwiecie
światło: świetle świateł
dziecko: dzieci dzieciom dziećmi dzieciach
oko: oczy oczu oczom oczami oczach oczyma
ucho: uszy uszu uszom uszami uszach
ręka: ręce ręku rękoma | rąk
mąż: męża mężowi mężem mężu mężowie mężów mężom mężami mężach
ząb: zęba zębowi zębem zębie zębów zębom zębami zębach | zęby
dąb: dęba dębu dębem dębie dęby dębów
błąd: błędu błędem błędzie błędy błędów błędom błędami błędach
ksiądz: księdza księdzu księdzem księża księży księżom księżmi księżach
wąż: węża wężowi wężem węże węży
święto: | świąt
miesiąc: miesięcy
pieniądz: pieniędzy pieniędzmi
przyjaciel: przyjaciół przyjaciółmi przyjaciołom przyjaciołach
brat: bracia braci braciom braćmi braciach bracie
ludzie: ludźmi
imię: imienia imieniu imieniem imiona imion imionom imionami imionach
ramię: ramienia ramieniu ramieniem ramiona ramion ramionom ramionami ramionach
bóg: boże
jezus: jezu
chrystus: chryste
okno: okien
gra: gry grę grą grze gier grami grach
łza: łzy łzę łzą łzie łzom łzami łzach | łez
mgła: mgieł mgłom mgłami mgłach
wojna: wojen
wiosna: wiosen
krzesło: krzeseł
szkło: szkieł
krew: krwi krwią
zły: zła złą złe zło złu złem źli źle
tło: tła tłu tłem tle tłom tłami tłach | teł
dno: dna dnu dnem dnom dnami dnach
miał: mieć miej mieli mieliśmy mieliście mieliby mielibyśmy mielibyście
wiedzieć: wiem wiesz wie wiemy wiecie
zjeść: zjem zjesz zje zjemy zjecie
spać: śpię śpi śpimy śpicie śpią śpij śpijcie śpiąc śpiący śpiąca śpiące śpiącego śpiącej śpiącemu śpiącą śpiącym śpiących śpiącymi | śpisz
siać: siej
wiać: wiej
śmiać: śmiej
rwać: rwiesz rwie rwiemy rwiecie rwij | rwę
zwać: zwę zwiesz zwie zwiemy zwiecie
ssać: ssiesz ssie ssiemy ssiecie ssij | ssę
słać: ślę ślesz śle ślemy ślecie
giąć: gnę gniesz gnie gniemy | gną
dmie: dmę dmiesz dmiemy dmiecie dęła dęło dęły | dmą dąć dął dęli
`;
