/**
 * Polska odmiana, której nie da się sprowadzić do rdzenia regułą: ruchome „e” (sen – snu,
 * dzień – dnia), wymiana samogłosek (świat – świecie, mąż – męża) i formy uzupełniające
 * (oko – oczy). Każdy wiersz to słowo podstawowe i jego formy, które mają trafić do tego samego
 * rdzenia. To celowo krótka lista najczęstszych słów; resztę załatwiają reguły w `tokens.ts`.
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
ręka: ręce rąk ręku rękoma
mąż: męża mężowi mężem mężu mężowie mężów mężom mężami mężach
ząb: zęba zębowi zębem zębie zęby zębów zębom zębami zębach
dąb: dęba dębu dębem dębie dęby dębów
błąd: błędu błędem błędzie błędy błędów błędom błędami błędach
ksiądz: księdza księdzu księdzem księża księży księżom księżmi księżach
wąż: węża wężowi wężem węże węży
święto: świąt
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
gra: gier
łza: łzy łzę łzą łzie łez łzom łzami łzach
mgła: mgieł mgłom mgłami mgłach
wojna: wojen
wiosna: wiosen
krzesło: krzeseł
szkło: szkieł
`;
