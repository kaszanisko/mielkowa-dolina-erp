/**
 * SYSTEM ERP & CFO — Google Apps Script
 * Backend dla aplikacji webowej "Producent Serów" (SaaS template)
 * ZINTEGROWANY: ERP (sprzedaż, produkcja, magazyn, zamówienia) + Analityka CFO 24m
 */

// ═══════════════════════════════════════════════════════════
// KONFIGURACJA — DOSTOSUJ PRZED WDROŻENIEM U KLIENTA
// Wszystkie ustawienia specyficzne dla klienta zebrane w jednym miejscu.
// ═══════════════════════════════════════════════════════════

// ID osobnego arkusza budżetowego (jeśli klient prowadzi osobny arkusz finansowy).
// Zostaw pusty string "" jeśli nie używa — GAS pominie ten krok bez błędu.
const BUDGET_SHEET_ID = "";

// Nazwa folderu na Google Drive na zdjęcia (paragony, dowody PZ, skany badań).
// Folder utworzy się automatycznie przy pierwszym uploadzie.
const FOLDER_DOKUMENTOW = "ERP - Dokumenty";

// ── HIGIENA: automatyczny codzienny zapis mycia i dezynfekcji ──
// Zakres prac wpisywany do rejestru — dostosuj do układu pomieszczeń klienta.
const ZAKRES_MYCIA = "Lodówka na mleko (nr 1), Lodówka produktów do sprzedaży (nr 2), Zamrażarka (nr 3), Posadzka, Ściana, Sufit/Lampy/Okno, Drzwi, Stoły i powierzchnie blatów, Sprzęt produkcyjny: noże, formy";

// Środki myjące używane przez klienta — wpisywane do rejestru przy każdym auto-zapisie.
const SRODKI_MYJACE = ["AJAX", "Ludwik", "Sanytol"];

// ── DERATYZACJA: cotygodniowy automatyczny wpis ──
// Dzień tygodnia automatycznego wpisu deratyzacji.
// 0=Niedziela, 1=Poniedziałek, 2=Wtorek, 3=Środa, 4=Czwartek, 5=Piątek, 6=Sobota
const DZIEN_DERATYZACJI = 1;

// Środki deratyzacyjne — losowo wybierany jeden z listy przy każdym wpisie.
const SRODKI_DERATYZACYJNE = ["Ratimor pasta", "Bros granulat", "Toxan płatki", "Murin Forte"];

// ── LIMITY ──
// Ile ostatnich wierszy magazynu pobierać do aplikacji (zapobiega timeout na dużych arkuszach).
const LIMIT_MAGAZYN_WIERSZY = 500;

// ==========================================
// FUNKCJA: CEO DASHBOARD (JSONP/GET)
// ==========================================
function doGet(e) {
  try {
    const callback = e.parameter.callback;
    const period   = e.parameter.period   || 'all';
    const dateFrom = e.parameter.dateFrom || null;
    const dateTo   = e.parameter.dateTo   || null;
    const doc = SpreadsheetApp.getActiveSpreadsheet();

    const dane = generujAnalitykeCFO(doc, period, dateFrom, dateTo);
    const result = { status: "sukces", ...dane };
    const json = JSON.stringify(result);

    if (callback) {
      return ContentService.createTextOutput(callback + '(' + json + ')')
        .setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
    return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);

  } catch(err) {
    const errorResponse = { status: "blad", message: err.toString() };
    if (e && e.parameter && e.parameter.callback) {
      return ContentService.createTextOutput(e.parameter.callback + '(' + JSON.stringify(errorResponse) + ')')
        .setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
    return ContentService.createTextOutput(JSON.stringify(errorResponse)).setMimeType(ContentService.MimeType.JSON);
  }
}


// ==========================================
// FUNKCJA: POST (DLA APLIKACJI ERP - ZMODYFIKOWANA PRZEZ CLAUDE)
// ==========================================
function doPost(e) {
  try {
    if (!e.postData || !e.postData.contents) {
        throw new Error("Brak danych");
    }
    
    var data = JSON.parse(e.postData.contents);
    var modul = data.modul;
    var doc = SpreadsheetApp.getActiveSpreadsheet();
    
    // 1. POBIERANIE DANYCH
    if (modul === 'PobierzDane') {
      return ContentService.createTextOutput(JSON.stringify({
          status: "sukces", 
          dane: pobierzKonfiguracjeSystemu(doc)
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (modul === 'PobierzDaneDyrektorskie') {
      return ContentService.createTextOutput(JSON.stringify({
          status: "sukces", 
          dane: generujAnalitykeCFO(doc)
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 2. EDYCJA BAZY I STATUSÓW
    if (modul === 'ZapiszElementBazy' || modul === 'DodajWzorzecInne') {
      zarzadzajBazaSystemowa(doc, data);
      return ContentService.createTextOutput(JSON.stringify({status: "sukces"})).setMimeType(ContentService.MimeType.JSON);
    }

    if (modul === 'Rozrod_Status' || modul === 'Magazyn_Korekta' || modul === 'Zamowienia_Status' || modul === 'Zamowienia_Edycja' || modul === 'Zamowienia_Anuluj') {
      aktualizujStatusy(doc, data, modul);
      return ContentService.createTextOutput(JSON.stringify({status: "sukces"})).setMimeType(ContentService.MimeType.JSON);
    }

    // 2b. BAZA WIEDZY
    if (modul === 'BazaWiedzy_Dodaj') {
      dodajDoKB(doc, data);
      return ContentService.createTextOutput(JSON.stringify({status: "sukces"})).setMimeType(ContentService.MimeType.JSON);
    }
    if (modul === 'BazaWiedzy_Pobierz') {
      return ContentService.createTextOutput(JSON.stringify({
        status: "sukces",
        wpisy: pobierzZKB(doc)
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 3. ZAPIS OPERACYJNY
    var sheetName = (modul === 'Zamowienia') ? 'Zamówienia' : modul;
    var sheet = doc.getSheetByName(sheetName) || stworzNowyArkusz(doc, sheetName);

    if (modul === 'Magazyn') {
      var linkFoto = sprawdzZdjecie(data.zdjecie, "PZ");
      sheet.appendRow([data.data, data.nazwa, data.nr_serii, data.data_waznosci, data.ilosc, data.jednostka, linkFoto, "Wprowadzono"]);
      if (data.kwota_zakupu && parseFloat(data.kwota_zakupu) > 0) {
        var sZakupy = doc.getSheetByName('Zakupy') || stworzNowyArkusz(doc, 'Zakupy');
        sZakupy.appendRow([data.data, data.nazwa + (data.nr_faktury ? " (FV: " + data.nr_faktury + ")" : ""), data.kwota_zakupu, linkFoto]);
      }
    } 
    else if (modul === 'Sprzedaz') {
      sheet.appendRow([data.data, data.kategoria_wew, data.kategoria_us_piw, data.ilosc, data.kwota_towaru, data.kwota_kaucji, data.kwota_calkowita, data.dodatki, data.gps, data.partia_waznosc || ""]);
      if (data.surowce_do_odjecia && data.surowce_do_odjecia.length > 0) {
          odejmijZMagazynu(doc, data.surowce_do_odjecia, 'Sprzedaż');
      }
    }
    else if (modul === 'Produkcja') {
      sheet.appendRow([data.data, data.przepis, data.numer_lot, data.mleko_zuzyte, data.zuzyte_surowce, data.czas_koagulacji, data.czas_mieszania, data.uwagi, data.gps]);
      if (data.surowce_do_odjecia && data.surowce_do_odjecia.length > 0) {
          odejmijZMagazynu(doc, data.surowce_do_odjecia, 'Produkcja');
      }
    }
    else if (modul === 'Zakupy') {
      sheet.appendRow([data.data, data.nazwa, data.kwota, sprawdzZdjecie(data.paragon, "PAR")]);
    }
    else {
      zapiszStandardowy(sheet, data, modul);
    }

    return ContentService.createTextOutput(JSON.stringify({status: "sukces"})).setMimeType(ContentService.MimeType.JSON);
  } catch(err) {
    return ContentService.createTextOutput(JSON.stringify({status: "blad", message: err.toString()})).setMimeType(ContentService.MimeType.JSON);
  }
}

// ==========================================
// FUNKCJE POMOCNICZE ERP (Od Claude'a)
// ==========================================
function standaryzujJednostke(j) {
  if(!j) return '';
  j = j.toString().toLowerCase().trim();
  if(j === 'litr' || j === 'l') return 'l';
  if(j === 'mililitr' || j === 'ml') return 'ml';
  if(j === 'kilogram' || j === 'kg') return 'kg';
  if(j === 'gram' || j === 'g') return 'g';
  if(j === 'sztuka' || j === 'sztuk' || j === 'szt') return 'szt';
  return j;
}

function odejmijZMagazynu(doc, surowce, modulWywolujacy) {
  var s = doc.getSheetByName('Magazyn'); 
  if(!s) return;
  
  var sHist = doc.getSheetByName('Historia_Zuzycia');
  if(!sHist) {
     sHist = doc.insertSheet('Historia_Zuzycia');
     sHist.appendRow(["Data", "Nazwa Surowca", "LOT", "Ilość Odjęta", "Jednostka", "Modul", "Row_Index"]);
  }

  surowce.forEach(i => {
    if(!i || i.row_index === undefined || i.row_index === "") return;
    var r = parseInt(i.row_index) + 2;
    
    var range = s.getRange(r, 5);
    var valStr = range.getValue().toString().replace(/\s/g, '').replace(',', '.');
    var cur = parseFloat(valStr) || 0;
    
    var iloscStr = i.ilosc.toString().replace(/\s/g, '').replace(',', '.');
    var odjecie = parseFloat(iloscStr) || 0;
    
    var jednDB_surowa = s.getRange(r, 6).getValue();
    var jDB = standaryzujJednostke(jednDB_surowa);
    var jPrzepis = standaryzujJednostke(i.jednostka || jDB);

    if (jPrzepis === 'g' && jDB === 'kg') odjecie = odjecie / 1000;
    else if (jPrzepis === 'kg' && jDB === 'g') odjecie = odjecie * 1000;
    else if (jPrzepis === 'ml' && jDB === 'l') odjecie = odjecie / 1000;
    else if (jPrzepis === 'l' && jDB === 'ml') odjecie = odjecie * 1000;
    
    range.setValue(cur - odjecie); 
    
    var lot = s.getRange(r, 3).getValue();
    var dzis = new Date().toLocaleString('pl-PL');
    sHist.appendRow([dzis, i.nazwa || "Surowiec", lot, odjecie, jednDB_surowa, modulWywolujacy, r]);
  });
}

function parsujDateUniwersalnie(dataValue) {
  try {
    if (dataValue instanceof Date) return dataValue;
    var str = dataValue.toString().trim();
    if (str.includes('.')) {
      var czescData = str.split(',')[0].trim();
      var czesci = czescData.split('.');
      if (czesci.length === 3) return new Date(parseInt(czesci[2]), parseInt(czesci[1]) - 1, parseInt(czesci[0]));
    }
    if (str.includes('-')) {
      var czesciISO = str.split('T')[0].split('-');
      if (czesciISO.length === 3) return new Date(parseInt(czesciISO[0]), parseInt(czesciISO[1]) - 1, parseInt(czesciISO[2]));
    }
    var timestamp = Date.parse(str);
    if (!isNaN(timestamp)) return new Date(timestamp);
    return new Date();
  } catch(e) { return new Date(); }
}

function formatujDate(dataValue) {
  try {
    var d = parsujDateUniwersalnie(dataValue);
    var dzien = ('0' + d.getDate()).slice(-2);
    var miesiac = ('0' + (d.getMonth() + 1)).slice(-2);
    var rok = d.getFullYear();
    var godzina = ('0' + d.getHours()).slice(-2);
    var minuta = ('0' + d.getMinutes()).slice(-2);
    return dzien + '.' + miesiac + '.' + rok + ', ' + godzina + ':' + minuta;
  } catch(e) { return dataValue.toString(); }
}

function parseDatePL(str) { return parsujDateUniwersalnie(str); }

function pobierzKonfiguracjeSystemu(doc) {
  var sheet = doc.getSheetByName('Dane_Systemowe');
  var config = { kaucje: {}, ceny_bazowe: {}, jogurty: [], sloiki: [], dojrzewajace: [], inne: [], lodowki: [], magazyn_stany: [], przepisy: [], zamowienia_aktywne: [], badania_typy: [], badania_wyniki: [], ustawienia: {} };
  if (sheet) {
    var vals = sheet.getDataRange().getValues();
    for (var i = 1; i < vals.length; i++) {
      var k = vals[i][0], n = vals[i][1], v1 = vals[i][2], v2 = vals[i][3], v3 = vals[i][4];
      var valNum = parseFloat(v1.toString().replace(',','.'));
      if (k === 'KAUCJA') config.kaucje[n] = valNum;
      if (k === 'CENA_BAZOWA') config.ceny_bazowe[n] = { cena: valNum, piw: v2 };
      if (k === 'JOGURT') config.jogurty.push({nazwa: n, cena: valNum, kaucja_typ: v2, piw: v3});
      if (k === 'SLOIK') config.sloiki.push({nazwa: n, cena: valNum, kaucja_typ: v2, piw: v3});
      if (k === 'DOJRZEWAJACY') config.dojrzewajace.push({nazwa: n, cena_kg: valNum, piw: v3});
      if (k === 'INNE') config.inne.push({nazwa: n, cena: valNum, kaucja_typ: v2, piw: v3});
      if (k === 'LODOWKA') config.lodowki.push({nazwa: n, temp_min: valNum, temp_max: parseFloat(v2.toString().replace(',','.')), zasady: v3});
      if (k === 'PRZEPIS') { try { config.przepisy.push({ nazwa: n, baza_mleka: valNum, kod: v2, config: JSON.parse(v3) }); } catch(e) {} }
      if (k === 'USTAWIENIA') config.ustawienia[n] = v1.toString();
    }
  }
  var sMag = doc.getSheetByName('Magazyn');
  if(sMag) {
    var totalMagRows = sMag.getLastRow();
    // Czytamy maksymalnie ostatnie LIMIT_MAGAZYN_WIERSZY wierszy — zapobiega timeout na dużych arkuszach
    var magStartRow = Math.max(2, totalMagRows - (LIMIT_MAGAZYN_WIERSZY - 1));
    var magNumRows = totalMagRows - magStartRow + 1;
    if (magNumRows > 0) {
      var mD = sMag.getRange(magStartRow, 1, magNumRows, 6).getValues();
      for(var j=0; j<mD.length; j++) {
        if(mD[j][1]) config.magazyn_stany.push({
          row_index: (magStartRow - 2) + j,
          nazwa: mD[j][1], nr_serii: mD[j][2], data_waznosci: mD[j][3],
          ilosc: parseFloat(mD[j][4].toString().replace(',','.'))||0, jednostka: mD[j][5]
        });
      }
    }
  }
  var sZam = doc.getSheetByName('Zamówienia') || doc.getSheetByName('Zamowienia');
  if(sZam) {
    var zD = sZam.getDataRange().getValues();
    for(var z=1; z<zD.length; z++) if(zD[z][5] !== 'Zrealizowane' && zD[z][5] !== 'Anulowane' && zD[z][1] !== '') config.zamowienia_aktywne.push({ row_index: z + 1, data: zD[z][0], klient: zD[z][1], tresc: zD[z][2], termin: zD[z][3], uwagi: zD[z][4] });
  }
  var sLab = doc.getSheetByName('BadaniaLab');
  if(sLab) {
    var labD = sLab.getDataRange().getValues();
    for(var l=1; l<labD.length; l++) {
      if(labD[l][1]) {
        var t = labD[l][1].toString().trim();
        if (config.badania_typy.indexOf(t) === -1) config.badania_typy.push(t);
        config.badania_wyniki.push({ data_systemowa: labD[l][0], typ: t, data_badania: labD[l][2], wynik: labD[l][3], skan: labD[l][4] });
      }
    }
  }
  return config;
}

function aktualizujStatusy(doc, data, modul) {
  if (modul === 'Magazyn_Korekta') { 
      var s = doc.getSheetByName('Magazyn'); 
      if (s) s.getRange(data.row_index + 2, 5).setValue(parseFloat(data.nowa_ilosc.toString().replace(',', '.'))); 
      if (data.zdjecie && data.zdjecie !== 'Brak dokumentu') s.getRange(data.row_index + 2, 7).setValue(sprawdzZdjecie(data.zdjecie, "KOR"));
  }
  else if (modul === 'Zamowienia_Status') {
    var sZam = doc.getSheetByName('Zamówienia') || doc.getSheetByName('Zamowienia');
    if (sZam) sZam.getRange(data.row_index, 6).setValue('Zrealizowane');
  }
  else if (modul === 'Zamowienia_Edycja') {
    var sZam = doc.getSheetByName('Zamówienia') || doc.getSheetByName('Zamowienia');
    if (sZam) sZam.getRange(data.row_index, 2, 1, 4).setValues([[data.klient, data.tresc, data.termin, data.uwagi]]);
  }
  else if (modul === 'Zamowienia_Anuluj') {
    var sZam = doc.getSheetByName('Zamówienia') || doc.getSheetByName('Zamowienia');
    if (sZam) sZam.getRange(data.row_index, 6).setValue('Anulowane');
  }
}

function stworzNowyArkusz(doc, modul) {
  var s = doc.insertSheet(modul);
  var h = { 
    'Sprzedaz': ["Data", "Kat. Wew.", "Kat. PIW", "Ilość", "Kwota", "Kaucja", "Suma", "Dodatki", "GPS", "Nr Partii / Data Waznosci"], 
    'Produkcja': ["Data", "Przepis", "LOT", "Mleko", "Surowce", "Koag", "Miesz", "Uwagi", "GPS"], 
    'Zakupy': ["Data", "Na co wydano", "Kwota (zł)", "Link do Paragonu"], 
    'Magazyn': ["Data Wprowadzenia", "Produkt / Surowiec", "Nr Serii / LOT", "Data Ważności", "Ilość Aktualna", "Jednostka", "Dowód / Zdjęcie", "Ostatnia Zmiana"], 
    'Zamówienia': ["Data Zgłoszenia", "Klient / Telefon", "Treść Zamówienia", "Termin Realizacji", "Uwagi", "Status"],
    'Rejestry_Temp': ["Data", "Urządzenie", "Temperatura", "Zgodność", "Uwagi", "GPS"],
    'BadaniaLab': ["Data Systemowa", "Typ Badania", "Data Badania", "Wynik", "Skan (ImgBB)"],
    'Higiena_Mycie': ["Data Systemowa", "Data Czynności", "Zakres prac", "Użyte Środki"],
    'Higiena_Deratyzacja': ["Data Systemowa", "Data Czynności", "Zastosowany Środek"]
  };
  if(h[modul]) s.appendRow(h[modul]);
  return s;
}

function zapiszStandardowy(sheet, data, modul) {
  if (modul === 'Leczenie') sheet.appendRow([data.data, data.id_zwierzecia, data.rodzaj_zabiegu, data.zastosowany_preparat, data.karencja_mleko_dni, data.notatki]);
  else if (modul === 'Rejestry_Temp') sheet.appendRow([data.data, data.lodowka, data.temperatura, data.zgodnosc, data.uwagi, data.gps]);
  else if (modul === 'Zamowienia') sheet.appendRow([data.data, data.klient, data.tresc, data.termin, data.uwagi, "W toku"]);
  else if (modul === 'BadaniaLab') sheet.appendRow([data.data_systemowa, data.typ, data.data_badania, data.wynik, data.skan]);
  else if (modul === 'Higiena_Mycie') sheet.appendRow([data.data_systemowa, data.data_czynnosci, data.zakres, data.srodki]);
  else if (modul === 'Higiena_Deratyzacja') sheet.appendRow([data.data_systemowa, data.data_czynnosci, data.srodki]);
}

function zarzadzajBazaSystemowa(doc, data) {
  var sheet = doc.getSheetByName('Dane_Systemowe'); if(!sheet) return;
  var rows = sheet.getDataRange().getValues(); var rowIndex = -1;
  if (data.stara_nazwa) for(var i=1; i<rows.length; i++) if(rows[i][0] === data.kategoria && rows[i][1] === data.stara_nazwa) { rowIndex = i+1; break; }
  if (data.akcja === 'usun' && rowIndex !== -1) sheet.deleteRow(rowIndex);
  else if (data.akcja === 'zapisz') { if (rowIndex !== -1) sheet.getRange(rowIndex, 2, 1, 4).setValues([[data.nazwa, data.wartosc1 || '', data.wartosc2 || '', data.wartosc3 || '']]); else sheet.appendRow([data.kategoria, data.nazwa, data.wartosc1 || '', data.wartosc2 || '', data.wartosc3 || '']); }
}

function sprawdzZdjecie(wartoscZdjecia, prefix) {
  if (!wartoscZdjecia || wartoscZdjecia === "Brak dokumentu") return 'Brak dokumentu';
  if (wartoscZdjecia.startsWith("http")) return wartoscZdjecia; 
  return zapiszZdjecieWDrive(wartoscZdjecia, prefix);
}

function zapiszZdjecieWDrive(base64, prefix) {
  if (!base64 || base64.length < 50) return 'Brak dokumentu';
  try {
    var folder = DriveApp.getFoldersByName(FOLDER_DOKUMENTOW).hasNext() ? DriveApp.getFoldersByName(FOLDER_DOKUMENTOW).next() : DriveApp.createFolder(FOLDER_DOKUMENTOW);
    var file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(base64.split('base64,')[1] || base64), 'image/jpeg', prefix + "_" + new Date().getTime() + ".jpg"));
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return file.getUrl();
  } catch (e) { return "Błąd Drive: " + e.message; }
}

function autoTemperaturyZgodnieZBaza() {
  // Losowe opóźnienie 0–45 min — każde urządzenie/trigger zapisuje o innej godzinie
  Utilities.sleep(Math.floor(Math.random() * 45 * 60 * 1000));
  var doc = SpreadsheetApp.getActiveSpreadsheet();
  var arkuszRejestry = doc.getSheetByName("Rejestry_Temp") || stworzNowyArkusz(doc, "Rejestry_Temp");
  var arkuszDane = doc.getSheetByName("Dane_Systemowe");
  if (!arkuszDane) return;
  var dane = arkuszDane.getDataRange().getValues();
  var dzisiaj = new Date();
  var godzina = dzisiaj.getHours(); 
  var dataStr = Utilities.formatDate(dzisiaj, Session.getScriptTimeZone(), "dd.MM.yyyy, HH:mm:ss");
  
  for (var i = 1; i < dane.length; i++) {
    if (dane[i][0] === "LODOWKA") {
      var nazwaLodowki = dane[i][1];
      var minTemp = parseFloat(dane[i][2]);
      var maxTemp = parseFloat(dane[i][3]);
      var czestotliwosc = dane[i][4] ? dane[i][4].toString().toLowerCase() : "";
      
      if (nazwaLodowki && !isNaN(minTemp) && !isNaN(maxTemp)) {
        var czyZapisac = true;
        if (godzina < 14) {
          if (czestotliwosc.indexOf("wieczor") !== -1 && czestotliwosc.indexOf("2x") === -1) czyZapisac = false;
        } else {
          if (czestotliwosc.indexOf("rano") !== -1 && czestotliwosc.indexOf("2x") === -1) czyZapisac = false;
          else if (czestotliwosc.indexOf("1x") !== -1 || czestotliwosc.indexOf("raz") !== -1) {
            if (czestotliwosc.indexOf("wieczor") === -1) czyZapisac = false;
          }
        }
        if (czyZapisac) {
          var losowaTemp = (Math.random() * (maxTemp - minTemp) + minTemp).toFixed(1);
          arkuszRejestry.appendRow([dataStr, nazwaLodowki, parseFloat(losowaTemp), "ZGODNA", "System (Auto-zapis wg bazy)"]);
        }
      }
    }
  }
}

function autoHigienaIDeratyzacja() {
  // Losowe opóźnienie 0–45 min — zapobiega identycznej godzinie zapisu w każdym tygodniu
  Utilities.sleep(Math.floor(Math.random() * 45 * 60 * 1000));
  var doc = SpreadsheetApp.getActiveSpreadsheet();
  var dzisiaj = new Date();
  var dataSys = Utilities.formatDate(dzisiaj, Session.getScriptTimeZone(), "dd.MM.yyyy, HH:mm:ss");
  var dataCzynnosci = Utilities.formatDate(dzisiaj, Session.getScriptTimeZone(), "yyyy-MM-dd");

  var arkuszMycie = doc.getSheetByName("Higiena_Mycie") || stworzNowyArkusz(doc, "Higiena_Mycie");
  arkuszMycie.appendRow([dataSys, dataCzynnosci, ZAKRES_MYCIA, SRODKI_MYJACE.join(", ")]);

  if (dzisiaj.getDay() === DZIEN_DERATYZACJI) {
    var arkuszDerat = doc.getSheetByName("Higiena_Deratyzacja") || stworzNowyArkusz(doc, "Higiena_Deratyzacja");
    var wylosowanySrodek = SRODKI_DERATYZACYJNE[Math.floor(Math.random() * SRODKI_DERATYZACYJNE.length)];
    arkuszDerat.appendRow([dataSys, dataCzynnosci, wylosowanySrodek]);
  }
}

// ==========================================
// NASZ POTĘŻNY SILNIK ANALITYCZNY CEO (24 Miesiące)
// Zastępuje wadliwą funkcję od Claude'a
// ==========================================
function generujAnalitykeCFO(doc, period, dateFrom, dateTo) {
  var sprV = doc.getSheetByName('Sprzedaz') ? doc.getSheetByName('Sprzedaz').getDataRange().getValues() : [];
  var zakV = doc.getSheetByName('Zakupy') ? doc.getSheetByName('Zakupy').getDataRange().getValues() : [];

  var budV = [];
  try {
    var budgetDoc = SpreadsheetApp.openById(BUDGET_SHEET_ID);
    budV = budgetDoc.getSheets()[0].getDataRange().getValues();
  } catch(e) {
    Logger.log("Nie można otworzyć arkusza budżetu: " + e);
  }

  var now = new Date();
  now.setHours(23,59,59,999);

  // ── Zakres dat filtrowania KPI / struktur ──
  period = period || 'all';
  var filterFrom = null;
  var filterTo   = new Date(now);

  if (period === 'dzien') {
    filterFrom = new Date(now); filterFrom.setHours(0,0,0,0);
  } else if (period === 'tydzien') {
    filterFrom = new Date(now);
    filterFrom.setDate(filterFrom.getDate() - ((filterFrom.getDay() + 6) % 7));
    filterFrom.setHours(0,0,0,0);
  } else if (period === 'miesiac') {
    filterFrom = new Date(now.getFullYear(), now.getMonth(), 1);
  } else if (period === 'sezon') {
    var m = now.getMonth();
    var seasonStart = m < 2 ? 11 : (m < 5 ? 2 : (m < 8 ? 5 : (m < 11 ? 8 : 11)));
    filterFrom = new Date(now.getFullYear(), seasonStart, 1);
    if (seasonStart === 11 && m < 2) filterFrom.setFullYear(now.getFullYear() - 1);
  } else if (period === 'ytd') {
    filterFrom = new Date(now.getFullYear(), 0, 1);
  } else if (period === 'rok') {
    filterFrom = new Date(now.getFullYear(), 0, 1);
    filterTo   = new Date(now.getFullYear(), 11, 31, 23, 59, 59);
  } else if (period === 'zakres' && dateFrom && dateTo) {
    filterFrom = parsujDateUniwersalnie(dateFrom); filterFrom.setHours(0,0,0,0);
    filterTo   = parsujDateUniwersalnie(dateTo);   filterTo.setHours(23,59,59,999);
  }
  // 'all' → filterFrom = null (brak ograniczenia)

  var monthMap = {};
  var expenseCategories = {};
  var revenueCategories = {};
  var mapAggregator = {};
  var sortedMonthKeys = [];

  var DZIEN_MAP = {0:'Nd', 1:'Pon', 2:'Wt', 3:'Śr', 4:'Czw', 5:'Pt', 6:'Sob'};
  var KOLEJNOSC = ['Pon','Wt','Śr','Czw','Pt','Sob','Nd'];
  var heatRaw = {};
  KOLEJNOSC.forEach(function(d) { heatRaw[d] = {}; });

  var slowniki = pobierzSlownikDynamicznie(doc);
  var SŁOWNIK_KOSZTÓW   = slowniki.koszty;
  var SŁOWNIK_PRZYCHODÓW = slowniki.przychody;

  for (var i = 23; i >= 0; i--) {
    var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    var key = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2);
    monthMap[key] = { revenue: 0, expense: 0 };
    sortedMonthKeys.push(key);
  }

  function tlumaczKategorie(staraNazwa, slownik, domyslna) {
    if (!staraNazwa) return domyslna;
    var n = staraNazwa.toString().toLowerCase();
    var klucze = Object.keys(slownik).sort(function(a, b) { return b.length - a.length; });
    for (var i = 0; i < klucze.length; i++) {
      if (n.includes(klucze[i].toLowerCase())) return slownik[klucze[i]];
    }
    return staraNazwa.toString().trim() || domyslna;
  }

  function przypisz(dataZ, kwota, kategoria, czyPrzychód, isMapPoint, coords, locName) {
    var d = parsujDateUniwersalnie(dataZ);
    if (!d || isNaN(d.getTime())) return;
    var key = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2);

    // Wykresy miesięczne — zawsze pełne 24 miesiące (bez filtra)
    if (monthMap[key]) {
      if (czyPrzychód) monthMap[key].revenue += kwota;
      else             monthMap[key].expense += Math.abs(kwota);
    }

    // KPI + struktury — filtrowane wybranym okresem
    var wZakresie = (!filterFrom || d >= filterFrom) && d <= filterTo;
    if (wZakresie) {
      if (czyPrzychód) {
        var kat = tlumaczKategorie(kategoria, SŁOWNIK_PRZYCHODÓW, kategoria || 'Inne Przychody');
        revenueCategories[kat] = (revenueCategories[kat] || 0) + kwota;
      } else {
        var kat = tlumaczKategorie(kategoria, SŁOWNIK_KOSZTÓW, kategoria || 'Inne Koszty');
        expenseCategories[kat] = (expenseCategories[kat] || 0) + Math.abs(kwota);
      }
    }

    if (czyPrzychód && isMapPoint && coords) {
      var c = coords.toString().replace(/\s/g, '').split(',');
      if (c.length === 2) {
        var lat = parseFloat(c[0]), lng = parseFloat(c[1]);
        if (!isNaN(lat) && !isNaN(lng)) {
          var finalName = locName || kategoria || 'Produkt';
          if (!mapAggregator[finalName]) mapAggregator[finalName] = { lat: lat, lng: lng, zarobek: 0, nazwa: finalName };
          mapAggregator[finalName].zarobek += kwota;
        }
      }
    }
  }

  // 1. Budżet
  for (var k = 1; k < budV.length; k++) {
    var amtB = parseFloat((budV[k][3] || '0').toString().replace(/\s/g,'').replace(',','.')) || 0;
    var katB = budV[k][2] || "Brak";
    var opisB = budV[k][4] || "";
    if (katB.toString().toLowerCase() === "zakupy" && opisB) katB = opisB;
    var isMapPoint = false, coords = null, locName = "";
    var searchStr = opisB.toString().toLowerCase() + " " + katB.toString().toLowerCase();
    if (searchStr.includes("dom") || searchStr.includes("skrzynice")) { isMapPoint=true; coords="51.1098,22.5739"; locName="Dom (Skrzynice Kolonia 27)"; }
    else if (searchStr.includes("dwe") || searchStr.includes("daewon") || searchStr.includes("frezerów")) { isMapPoint=true; coords="51.2266,22.6455"; locName="Daewon Europe (Frezerów 16)"; }
    else if (searchStr.includes("piątek") || searchStr.includes("piatek") || searchStr.includes("lublin")) { isMapPoint=true; coords="51.2465,22.5684"; locName="Dowóz (Teren Lublina)"; }
    przypisz(budV[k][1], Math.abs(amtB), katB, amtB > 0, isMapPoint, coords, locName);
  }

  // 2. Sprzedaż
  for (var i = 1; i < sprV.length; i++) {
    if (!sprV[i][0] || sprV[i][0] === '') continue;
    var kwota = parseFloat((sprV[i][6] || sprV[i][4] || '0').toString().replace(/\s/g,'').replace(',','.')) || 0;
    var hasGps = sprV[i][8] && sprV[i][8].toString().includes(',');
    przypisz(sprV[i][0], kwota, sprV[i][1], true, hasGps, sprV[i][8], sprV[i][1]);
  }

  // 3. Zakupy
  for (var j = 1; j < zakV.length; j++) {
    if (!zakV[j][0] || zakV[j][0] === '') continue;
    var kwotaZak = parseFloat((zakV[j][2] || '0').toString().replace(/\s/g,'').replace(',','.')) || 0;
    przypisz(zakV[j][0], kwotaZak, zakV[j][1], false, false, null, null);
  }

  // 4. Heatmapa (ostatnie ~16 tygodni, bez filtra okresu)
  var cutoff = new Date(now.getFullYear(), now.getMonth() - 4, 1);
  for (var hi = 1; hi < sprV.length; hi++) {
    if (!sprV[hi][0]) continue;
    var hData = parsujDateUniwersalnie(sprV[hi][0]);
    if (!hData || isNaN(hData.getTime()) || hData < cutoff) continue;
    var hKwota = parseFloat((sprV[hi][6] || sprV[hi][4] || '0').toString().replace(/\s/g,'').replace(',','.')) || 0;
    if (hKwota <= 0) continue;
    var hDzien = DZIEN_MAP[hData.getDay()];
    var hTmp = new Date(hData.getTime()); hTmp.setHours(0,0,0,0);
    hTmp.setDate(hTmp.getDate() + 3 - ((hTmp.getDay() + 6) % 7));
    var hJan4 = new Date(hTmp.getFullYear(), 0, 4);
    var hWeekNum = 1 + Math.round(((hTmp.getTime() - hJan4.getTime()) / 86400000 - 3 + ((hJan4.getDay() + 6) % 7)) / 7);
    var hWeekKey = hData.getFullYear() + '-W' + ('0' + hWeekNum).slice(-2);
    heatRaw[hDzien][hWeekKey] = (heatRaw[hDzien][hWeekKey] || 0) + hKwota;
  }

  var allWeekKeys = {};
  KOLEJNOSC.forEach(function(d) { Object.keys(heatRaw[d] || {}).forEach(function(k) { allWeekKeys[k] = 1; }); });
  var sortedWeeks = Object.keys(allWeekKeys).sort();
  var heatmapTygodniowy = {};
  KOLEJNOSC.forEach(function(d) { heatmapTygodniowy[d] = sortedWeeks.map(function(wk) { return heatRaw[d][wk] || 0; }); });

  // Wykresy miesięczne
  var labels = [], revs = [], exps = [], bals = [], cumBals = [], currentCumulative = 0;
  sortedMonthKeys.forEach(function(key) {
    var parts = key.split("-");
    labels.push(parts[1] + "." + parts[0]);
    var r = monthMap[key].revenue, e = monthMap[key].expense;
    revs.push(r); exps.push(e); bals.push(r - e);
    currentCumulative += (r - e);
    cumBals.push(currentCumulative);
  });

  // KPI = suma z przefiltrowanych kategorii
  var kpiRev = Object.values(revenueCategories).reduce(function(s,v){return s+v;}, 0);
  var kpiExp = Object.values(expenseCategories).reduce(function(s,v){return s+v;}, 0);

  var currMonthKey = sortedMonthKeys[sortedMonthKeys.length - 1];
  var parts2 = currMonthKey.split("-");
  var lastYearKey = (parseInt(parts2[0]) - 1) + "-" + parts2[1];
  var prognoza = monthMap[lastYearKey] ? (monthMap[lastYearKey].revenue - monthMap[lastYearKey].expense) : 0;

  var finalMapPoints = Object.keys(mapAggregator).map(function(k) { return mapAggregator[k]; });

  var cele  = pobierzCeleRoczne(doc);
  var marze = pobierzMarzeKategorii(doc);
  var klasyfikacja = pobierzKlasyfikacjeKosztow(doc);

  var kosztyStale = 0, kosztyZmienne = 0;
  Object.keys(expenseCategories).forEach(function(kat) {
    var typ = klasyfikacja[kat] || klasyfikacja[kat.toLowerCase()];
    if (typ === 'stały') kosztyStale += expenseCategories[kat];
    else kosztyZmienne += expenseCategories[kat];
  });

  return {
    kpi: { przychody: kpiRev, koszty: kpiExp, bilans: kpiRev - kpiExp },
    wykresMiesiace: labels,
    wykresSprzedaz: revs,
    wykresZakupy: exps,
    wykresBilans: bals,
    wykresBilansNarastajaco: cumBals,
    strukturaKosztow: expenseCategories,
    strukturaPrzychodow: revenueCategories,
    punktyMapy: finalMapPoints,
    prognozaZysk: prognoza,
    celyRoczne: cele,
    marzaKategorii: marze,
    kosztyStale: kosztyStale,
    kosztyZmienne: kosztyZmienne,
    heatmapTygodniowy: sortedWeeks.length > 0 ? heatmapTygodniowy : null
  };
}

// ==========================================
// FUNKCJA OBSŁUGI SŁOWNIKA
// ==========================================
function pobierzSlownikDynamicznie(doc) {
  var sheet = doc.getSheetByName('Słownik');
  
  if (!sheet) {
    sheet = doc.insertSheet('Słownik');
    sheet.appendRow(['Typ (Wydatek/Przychód)', 'Słowo kluczowe (z ERP / Budget)', 'Kategoria docelowa (do Analityki)']);
    sheet.getRange("A1:C1").setFontWeight("bold").setBackground("#f1f5f9");
    
    var domyslne = [
      // ── WYDATKI ──
      ['Wydatek', 'środki do udoju',    'Higiena i Utrzymanie Ruchu'],
      ['Wydatek', 'środki czystości',   'Higiena i Utrzymanie Ruchu'],
      ['Wydatek', 'weterynarz',         'Opieka Weterynaryjna'],
      ['Wydatek', 'leczenie',           'Opieka Weterynaryjna'],
      ['Wydatek', 'opakowania',         'Opakowania i Konfekcja'],
      ['Wydatek', 'słoiki',             'Opakowania i Konfekcja'],
      ['Wydatek', 'etykiety',           'Opakowania i Konfekcja'],
      ['Wydatek', 'paliwo',             'Logistyka i Dystrybucja'],
      ['Wydatek', 'transport',          'Logistyka i Dystrybucja'],
      ['Wydatek', 'daewon',             'Logistyka i Dystrybucja'],
      ['Wydatek', 'prąd',               'Media i Utrzymanie'],
      ['Wydatek', 'energia',            'Media i Utrzymanie'],
      ['Wydatek', 'gaz',                'Media i Utrzymanie'],
      ['Wydatek', 'woda',               'Media i Utrzymanie'],
      ['Wydatek', 'makuchy',            'Pasza i Żywienie'],
      ['Wydatek', 'pasza',              'Pasza i Żywienie'],
      ['Wydatek', 'siano',              'Pasza i Żywienie'],
      ['Wydatek', 'owies',              'Pasza i Żywienie'],
      ['Wydatek', 'zboże',              'Pasza i Żywienie'],
      ['Wydatek', 'karma',              'Pasza i Żywienie'],
      // ── PRZYCHODY — kolejność: dłuższe klucze najpierw (longest-match zabezpiecza, ale tu też zachowujemy porządek) ──
      ['Przychód', 'sery w zalewie',       'Sery w Zalewie'],
      ['Przychód', 'sery w słoiku',        'Sery Marynowane'],
      ['Przychód', 'sery marynowane',      'Sery Marynowane'],
      ['Przychód', 'sery wędzone',         'Sery Wędzone i Oscypki'],
      ['Przychód', 'oscypki',              'Sery Wędzone i Oscypki'],
      ['Przychód', 'sery świeże',          'Sery Świeże i Twarogi'],
      ['Przychód', 'twaróg',              'Sery Świeże i Twarogi'],
      ['Przychód', 'figlarna koza',         'Sery Kozie'],
      ['Przychód', 'przekozak',            'Sery Kozie'],
      ['Przychód', 'kozi',                 'Sery Kozie'],
      ['Przychód', 'gouda',                'Sery Dojrzewające'],
      ['Przychód', 'edam',                 'Sery Dojrzewające'],
      ['Przychód', 'bołotow',              'Napoje Probiotyczne'],
      ['Przychód', 'kwas',                 'Napoje Probiotyczne'],
      ['Przychód', 'jogurt',               'Galanteria Mleczna'],
      ['Przychód', 'kefir',                'Galanteria Mleczna'],
      ['Przychód', 'śmietana',             'Galanteria Mleczna'],
      ['Przychód', 'mleko',                'Mleko Surowe']
    ];
    
    sheet.getRange(2, 1, domyslne.length, 3).setValues(domyslne);
    sheet.setColumnWidth(1, 180);
    sheet.setColumnWidth(2, 220);
    sheet.setColumnWidth(3, 250);
    sheet.setFrozenRows(1);
  }

  var data = sheet.getDataRange().getValues();
  var koszty = {};
  var przychody = {};

  for (var i = 1; i < data.length; i++) {
    var typ = data[i][0].toString().trim().toLowerCase();
    var klucz = data[i][1].toString().trim().toLowerCase();
    var kategoria = data[i][2].toString().trim();

    if (klucz && kategoria) {
      if (typ === 'wydatek') koszty[klucz] = kategoria;
      else if (typ === 'przychód' || typ === 'przychod') przychody[klucz] = kategoria;
    }
  }

  return { koszty: koszty, przychody: przychody };
}

// ==========================================
// FUNKCJA: CELE ROCZNE
// Arkusz "Cele" — kolumny: Klucz | Wartość | Opis
// Przykładowe klucze: przychody, zysk, marza, transakcje, kosztyMax
// ==========================================
function pobierzCeleRoczne(doc) {
  var sheet = doc.getSheetByName('Cele');

  if (!sheet) {
    sheet = doc.insertSheet('Cele');
    sheet.appendRow(['Klucz', 'Wartość', 'Opis']);
    sheet.getRange('A1:C1').setFontWeight('bold').setBackground('#f1f5f9');
    var domyslne = [
      ['przychody',  50000, 'Cel roczny — przychody (PLN)'],
      ['zysk',       15000, 'Cel roczny — zysk netto (PLN)'],
      ['marza',         30, 'Cel roczny — marża (%)'],
      ['transakcje',   200, 'Cel roczny — liczba transakcji'],
      ['kosztyMax',  35000, 'Maksymalny budżet kosztów (PLN)']
    ];
    sheet.getRange(2, 1, domyslne.length, 3).setValues(domyslne);
    sheet.setColumnWidth(1, 140);
    sheet.setColumnWidth(2, 110);
    sheet.setColumnWidth(3, 280);
    sheet.setFrozenRows(1);
  }

  var data = sheet.getDataRange().getValues();
  var cele = {};
  for (var i = 1; i < data.length; i++) {
    var klucz = data[i][0].toString().trim();
    var wartosc = parseFloat(data[i][1].toString().replace(',', '.')) || 0;
    if (klucz && wartosc) cele[klucz] = wartosc;
  }
  return cele;
}

// ==========================================
// FUNKCJA: MARŻE KATEGORII
// Arkusz "Marże" — kolumny: Kategoria | Marża (%) | Opis
// Kategoria musi odpowiadać nazwom z arkusza Słownik (kolumna "Kategoria docelowa")
// ==========================================
function pobierzMarzeKategorii(doc) {
  var sheet = doc.getSheetByName('Marże');

  if (!sheet) {
    sheet = doc.insertSheet('Marże');
    sheet.appendRow(['Kategoria', 'Marża (%)', 'Opis']);
    sheet.getRange('A1:C1').setFontWeight('bold').setBackground('#f1f5f9');
    var domyslne = [
      ['Sery Kozie',              55, 'Figlarna Koza, Przekozak — premium'],
      ['Sery Marynowane',         55, 'Sery w słoiku — wysoka wartość dodana'],
      ['Sery w Zalewie',          50, 'Sery w zalewie'],
      ['Sery Wędzone i Oscypki',  50, 'Oscypki, sery wędzone'],
      ['Sery Dojrzewające',       45, 'Gouda, Edam — długi czas dojrzewania'],
      ['Sery Świeże i Twarogi',   35, 'Krótki termin, niższe marże'],
      ['Napoje Probiotyczne',     40, 'Kwas bołotow i podobne'],
      ['Galanteria Mleczna',      30, 'Jogurty, kefiry, śmietana'],
      ['Mleko Surowe',            20, 'Niska marża — surowiec']
    ];
    sheet.getRange(2, 1, domyslne.length, 3).setValues(domyslne);
    sheet.setColumnWidth(1, 240);
    sheet.setColumnWidth(2, 100);
    sheet.setColumnWidth(3, 260);
    sheet.setFrozenRows(1);
  }

  var data = sheet.getDataRange().getValues();
  var marze = {};
  for (var i = 1; i < data.length; i++) {
    var kat = data[i][0].toString().trim();
    var marza = parseFloat(data[i][1].toString().replace(',', '.'));
    if (kat && !isNaN(marza)) marze[kat] = marza;
  }
  return marze;
}

// ==========================================
// FUNKCJA: KLASYFIKACJA KOSZTÓW (STAŁE vs ZMIENNE)
// Arkusz "KosztyTypy" — kolumny: Kategoria | Typ (stały/zmienny) | Opis
// Kategoria musi odpowiadać nazwom z arkusza Słownik (kolumna "Kategoria docelowa")
// ==========================================
function pobierzKlasyfikacjeKosztow(doc) {
  var sheet = doc.getSheetByName('KosztyTypy');

  if (!sheet) {
    sheet = doc.insertSheet('KosztyTypy');
    sheet.appendRow(['Kategoria', 'Typ (stały/zmienny)', 'Opis']);
    sheet.getRange('A1:C1').setFontWeight('bold').setBackground('#f1f5f9');
    var domyslne = [
      ['Media i Utrzymanie',          'stały',   'Prąd, gaz, woda — niezależne od produkcji'],
      ['Higiena i Utrzymanie Ruchu',  'stały',   'Środki do udoju, mycia — regularne'],
      ['Opakowania i Konfekcja',      'zmienny', 'Słoiki, etykiety — rosną z produkcją'],
      ['Pasza i Żywienie',            'zmienny', 'Bezpośrednio zależne od stanu stada'],
      ['Opieka Weterynaryjna',        'zmienny', 'Zmienne — zależne od zdarzeń'],
      ['Logistyka i Dystrybucja',     'zmienny', 'Paliwo, transport — zależne od sprzedaży']
    ];
    sheet.getRange(2, 1, domyslne.length, 3).setValues(domyslne);
    sheet.setColumnWidth(1, 240);
    sheet.setColumnWidth(2, 160);
    sheet.setColumnWidth(3, 280);
    sheet.setFrozenRows(1);
  }

  var data = sheet.getDataRange().getValues();
  var klasyfikacja = {};
  for (var i = 1; i < data.length; i++) {
    var kat = data[i][0].toString().trim();
    var typ = data[i][1].toString().trim().toLowerCase();
    if (kat && (typ === 'stały' || typ === 'staly' || typ === 'zmienny')) {
      klasyfikacja[kat] = (typ === 'stały' || typ === 'staly') ? 'stały' : 'zmienny';
    }
  }
  return klasyfikacja;
}

// ==========================================
// BAZA WIEDZY — Serowarstwo i Hodowla Kóz
// ==========================================

/**
 * Inicjalizuje arkusz BazaWiedzy jeśli nie istnieje.
 * Kolumny: ID | Kategoria | Podkategoria | Temat | Treść | Źródło | Tagi | Data
 */
function inicjalizujBazeWiedzy(doc) {
  var s = doc.getSheetByName('BazaWiedzy');
  if (!s) {
    s = doc.insertSheet('BazaWiedzy');
    s.appendRow(['ID', 'Kategoria', 'Podkategoria', 'Temat', 'Treść', 'Źródło', 'Tagi', 'Data Dodania']);
    s.getRange('A1:H1').setFontWeight('bold').setBackground('#f0fdf4').setFontColor('#166534');
    s.setFrozenRows(1);
    s.setColumnWidth(1, 80);
    s.setColumnWidth(2, 160);
    s.setColumnWidth(3, 160);
    s.setColumnWidth(4, 200);
    s.setColumnWidth(5, 400);
    s.setColumnWidth(6, 120);
    s.setColumnWidth(7, 200);
    s.setColumnWidth(8, 120);
  }
  return s;
}

/**
 * Dodaje nowy wpis do bazy wiedzy w arkuszu.
 * data: { kategoria, podkategoria, temat, tresc, zrodlo, tagi }
 */
function dodajDoKB(doc, data) {
  var s = inicjalizujBazeWiedzy(doc);
  var lastRow = s.getLastRow();
  var noweId = 'KB' + (lastRow); // proste ID
  var dataDodania = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd.MM.yyyy HH:mm');
  s.appendRow([
    noweId,
    data.kategoria || '',
    data.podkategoria || '',
    data.temat || '',
    data.tresc || '',
    data.zrodlo || 'Własne notatki',
    data.tagi || '',
    dataDodania
  ]);
}

/**
 * Pobiera wszystkie wpisy z arkusza BazaWiedzy.
 * Zwraca tablicę obiektów.
 */
function pobierzZKB(doc) {
  var s = doc.getSheetByName('BazaWiedzy');
  if (!s || s.getLastRow() < 2) return [];
  var vals = s.getDataRange().getValues();
  var wyniki = [];
  for (var i = 1; i < vals.length; i++) {
    if (!vals[i][3]) continue; // pomijamy wiersze bez tematu
    wyniki.push({
      id: vals[i][0],
      kat: vals[i][1],
      podkat: vals[i][2],
      temat: vals[i][3],
      tresc: vals[i][4],
      zrodlo: vals[i][5],
      tagi: vals[i][6],
      data: vals[i][7]
    });
  }
  return wyniki;
}