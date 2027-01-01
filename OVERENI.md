## Account Monitor 0.4.6

Při potížích s přímým startem balíčkové verze Codexu zkusí monitor spuštění přes Windows. Pokud spojení dorazí pozdě, monitor po dobu 15 minut od zahájení přechodu ověřuje původní plán a cílový účet. Obnoví nejvýše jednou pouze dosud neodeslaná pokračování. Při nejasném doručení nebo změně práce neposílá zprávu znovu. Ruční vypnutí automatiky má přednost.

Monitor při souběhu počká na doběhnutí aktivních úloh a před přepnutím znovu ověří každý chat přerušený limitem. Po restartu ověří připravenost skupiny a uloží potvrzení pro jednotlivé chaty. Běh jiného chatu sám o sobě neruší už doložené pokračování. Při nejasném výsledku se zpráva neopakuje.

Reset přechodu umožňuje ukončit i neaktivní obnovu bez nové zprávy a bez změny účtu. Při krátkém zablokování souboru se stavem monitor zopakuje zápis. Před odesláním vždy kontroluje aktuální účet a dostupnost cíle. Automatické kontroly nečerpají uložené resety limitu.

## Account Monitor 0.4.3

Pokud monitor na stejném účtu zaznamená přechod více rozpracovaných úloh do chyby vyčerpání limitu, uloží jejich identifikátory a původní tahy do jednoho plánu. Spuštění dalšího chatu nebo změna původního tahu před zavřením přechod zastaví. Po jednom přepnutí se každému vybranému chatu předává samostatné pokračování. Úspěch vyžaduje potvrzení všech zpráv. Při neúplném potvrzení se zprávy automaticky neopakují. Čekající dotazy a jiné chyby se do skupiny nezahrnují.

## Account Monitor 0.4.2

Po souhlasu okna monitor sleduje ukončení procesu a vyčká i na později ukončené podřízené procesy. Při dočasně nedostupném přihlášení čeká až deset sekund na dvě shodná ověření původního účtu. Při změně identity nebo opětovném spuštění se přechod zastaví bez přepsání účtu. Odmítnutí zavření se respektuje. Pokračování vyžaduje původní chat a potvrzení nového tahu.

## Account Monitor 0.4.1

Při dočasně chybějící identitě se po úspěšném načtení limitů znovu ověří účet bez další obnovy přihlášení. Při čekání na zálohu jsou povoleny dva přednostní pokusy s odstupem alespoň 30 sekund. Běžné prodlevy po dočasné chybě jsou nejvýše pět minut. Potvrzené odmítnutí přihlášení vyžaduje nové přihlášení. Přehled upozorňuje na neověřenou zálohu. Pokračování vyžaduje ověřený cíl a původní úlohu.

## Account Monitor 0.4.0

Simulace v obou směrech pokrývají čekající vedlejší chat, přerušenou i běžící úlohu, kontrolu nového tahu, obnovení po výpadku, odmítnutí souběhu a zabránění duplicitní zprávě. Skutečné přepnutí ověřte samostatně podle historie a potvrzení stejného chatu.

## Account Monitor 0.3.9

Kontrola v prohlížeči ověřuje trvalou viditelnost a umístění resetu, zablokování při přepínání a nejistém odeslání, zrušení dialogu a oba typy potvrzeného zrušení na zkušebních datech.

## Account Monitor 0.3.8

Testy ověřují zrušení neodeslaného přechodu na původním i cílovém účtu, odmítnutí jiného plánu, souběhu a nejistého odeslání. Při odmítnutí obnovy musí zůstat zachovaný původní záznam přechodu. Testy rozhraní ověřují potvrzení a zrušení dialogu na zkušebních datech.

## Account Monitor 0.3.7

Kontroly pokrývají režimy účtů, omezení kontrol na povolené karty, prahy připravenosti, čerstvost údajů, dostupnost pomocníka, stav přenosu a ruční potvrzení resetů. Simulace používají zkušební účty a neodesílají zprávy do skutečných konverzací.

## Account Monitor 0.3.6

Prošlo 235 testů Node, sestavení a regresní kontroly pomocníka i přenosu zpráv. Test v Edge se simulovanými účty ověřil stav tlačítka při neplatném výběru a dostupnost ručního přepnutí. Testovací kopie instalace ověřila kontrolní součty pomocníka a odmítnutí poškozeného i rozšířeného balíčku.

Živé účty nebyly přepínány. Kontrola limitů ani automatika neuplatňuje reset. Použití resetu vyžaduje samostatné ruční potvrzení.

## Account Monitor 0.3.1

Při přepnutí bez chatu se Codex spustí bez odkazu na vlákno. Pokud se aplikaci nepodaří otevřít, monitor po krátké prodlevě znovu ověří, zda běží, a může ji ještě jednou spustit. Rozběhnutou aplikaci pod správným účtem rozpozná i po ručním otevření. Potvrdí pouze přechod bez chatu, u kterého už byla změna účtu provedena. Neodesílá přitom žádnou zprávu. Při další aktualizaci se nečinná stránka přehledu sama načte znovu.

## Account Monitor 0.3.0

Ruční volba bez rozpracované úlohy přepne pouze účet. Před zavřením aplikace se kontroluje cílový limit a původní úloha. Po návratu se ověřuje konkrétní pokračování podle potvrzení od aplikace. Při výpadku ověřování se opakuje jen čtení stavu. Při nejasném výsledku se zpráva znovu neposílá. Běžné kontroly a automatické přepínání nikdy neuplatňují reset.

Při poklesu na 10 % se zobrazí připravené účty. Po více než 24 hodinách neúspěšných kontrol karta doporučí ověření přihlášení. Skrytí karty mění pouze zobrazení.

Pro čistou instalaci použijte soubor Windows x64 ZIP a spusťte Install.ps1. Při aktualizaci nejprve zálohujte instalaci a zachovejte místní nastavení. Instalátor existující složku nepřepíše. Do instalačního archivu nepatří nastavení adaptéru konkrétního počítače.

## Oprava pripravy chatu bez nazvu / unnamed chat preparation

CZ: Opraveno selhani SwitchTitle.Stamp pred zmenou uctu. Prepinani zachova presny overeny identifikator chatu a puvodni nazev, vcetne chybejiciho nazvu. Nazev se neopatruje datem ani nemení. Blokace nejednoznacne ulohy a cekajiciho schvaleni zustavaji. Regrese pouziva synteticky backend; skutecne predani touto verzi zatim neni overene.

EN: Fixed SwitchTitle.Stamp failure before account application. Preparation preserves the verified thread ID and original title, including absent titles, without timestamping or renaming. Ambiguous work and pending approvals remain blocked. Regression coverage uses a synthetic backend; a live handoff with this version is not yet verified.

# Overeni 0.2.20

Reprodukce v Edge pred opravou: obnova mezi pointerdown a pointerup zpusobila 0 pozadavku. Po oprave stejny test odesle prave 1 pozadavek. Regrese navic overuje klavesnici, pointercancel, blokaci duplicitniho kliknuti a zachovani chyb po obnoveni. scripts/test-browser-switch.cjs vyzaduje Playwright a Edge; vsechny HTTP pozadavky nahrazuje syntetickym API a neprepina skutecne ucty. Spusteni: node scripts/test-browser-switch.cjs.

Toto vydani nema novy zivy test zmeny identity a pokracovani. Opravuje ztracene kliknuti; neprokazuje trvalost prihlaseni ani nerusi ochranu nejednoznacne rozpracovane ulohy.

# Ověření opravy 0.2.7

Živá kontrola našla přechod zastavený ve fázi BackingUp bez změny účtu a bez odeslání pokračování. Vybraný chat měl prázdné pole name v thread/read, ale platný název v zachyceném stavu desktopu. Pomocník nyní zachovává tento název bez přejmenování. Chybějí-li oba názvy, přechod se stále zastaví před změnou účtu. Automatika ukazuje konkrétní fázi nedokončeného přechodu.

Prošlo 47 testů soukromé edice, 49 testů veřejné edice a 24 kontrol pomocníka .NET. Regrese zahrnují prázdný název, přednost uloženého názvu a odmítnutí chatu bez ověřeného názvu. Skutečné přepnutí během dalších běžících úloh nebylo při této opravě vyvoláváno; úplné ověření automatiky při skutečném vyčerpání zůstává otevřené.

# Ověření verze 0.2.6

Prošlo všech 46 testů soukromé edice, 48 testů veřejné edice a 20 regresních kontrol každého sestaveného pomocníka .NET. Nové kontroly ověřují výměnu účtu se zálohou přesných původních dat, zachování historie podle identity při změně pořadí, vypnutí automatiky, prázdné údaje nového účtu, blokaci nedokončeného přechodu a odmítnutí poškozené konfigurace. Veřejný distribuční seznam obsahuje pouze příkladové adresy example.com.

Živě byla ověřena instalace 0.2.6, úspěšná migrace čtyř karet, zachování aktuální identity a připravený pomocník bez nedokončeného přechodu. Nový účet byl připojen oficiálním přihlášením, služba potvrdila jeho identitu, tarif a aktuální limity. Jeho přepnutí s pokračováním není tímto ověřeno. Původní stav a chráněný trezor zůstaly v místní záloze; vyřazený účet není zahrnut do dalších kontrol.

# Dřívější ověření verze 0.2.5

Prošlo 38 testů Node a 20 kontrol pomocníka .NET (soukromé edici 37 úplných testů před přidáním předplatného a následně všech 7 testů dashboardu). Kontroly zahrnují autentizaci místního HTTP rozhraní, izolaci konfigurace, výpadek procesu, částečné přepnutí, nejasné odeslání, čekající schválení, odpočet a předplatné. Veřejný distribuční seznam používá pouze adresy example.com a prošel kontrolou citlivých vzorů.

Živě byl ověřen přechod mezi dvěma funkčními účty: identita, zachovaný název, nové pokračování, vyčištění přechodu a přežití monitoru. Návrat původně uvázl při obnově druhého chatu; po doplnění nového zjištění spojení byl připravený přechod dokončen. Další pozorovaný přechod opět zachoval hostitele i pokračování.

Záznam posledního přechodu nedokazuje spouštěč automatického vyčerpání: snímek zdroje obsahoval 98 procent a záznam pokusů automatiky byl prázdný. Úplný test tohoto spouštěče je otevřený. Některá přihlášení hlásila chybu služby a uživatel požádal pokračovat bez jejich obnovy. Starší test 12 směrů patřil předchozí verzi a není důkazem opravy nového selhání.

Kruhový odpočet a platnost předplatného byly zkontrolovány také v místním rozhraní. Údaj o platnosti pochází z posledního přihlášení; datum další platby není ověřené. Soukromé údaje ani živé testovací záznamy nejsou součástí distribuce.