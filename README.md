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

Při automatickém přepínání se chat čekající na schválení nebo odpověď nevybírá. Jiná jednoznačně určená rozpracovaná úloha může pokračovat. Další skutečně běžící úloha přepnutí zastaví. Ruční přepínání zůstává opatrnější. Monitor za uživatele nic neschvaluje. Po restartu Codexu může být nutné znovu otevřít původní čekající požadavek.

## Account Monitor 0.3.9

Tlačítko **Reset přechodu** je stále vedle **Obnovit údaje**. Když je šedé, najetím myší zjistíte důvod. Červené tlačítko po potvrzení zruší nedokončený přechod bez změny účtu, odeslání zprávy nebo čerpání resetu limitu.

## Account Monitor 0.3.8

U nedokončeného přechodu použijte **Reset přechodu**. Po potvrzení zůstane přihlášený současný účet. Monitor uvolní blokaci bez odeslání zprávy, spuštění Codexu nebo čerpání resetu limitu. Vypnutá automatika zůstane vypnutá.

Při aktivním přepínání nebo nejasném výsledku odesílání není reset dostupný. Pomocník před zrušením znovu ověří přechod a přihlášený účet. Pokud se stav změnil, obnovte přehled.

## Account Monitor 0.3.7

V přehledu otevřete Režimy účtů. Aktivní účty jsou zařazené do automatiky, pouze ruční zůstávají sledované. Vypnuté účty se nekontrolují a nelze je vybrat k přepnutí. Přihlašovací údaje zůstanou v místním trezoru. U staršího souboru automatic-accounts.json budou karty mimo allowedIds vypnuté. Nastavení verze 2 používá také manualIds. Skrytí karty je pouze volba zobrazení.

Kontrola probíhá při zapnuté automatice každých 30 sekund. Při 80 % využití sledujte přihlášení náhrady, při 90 % dostupnost a při 95 % varování. Přechod vyžaduje potvrzené vyčerpání a ověřený cíl. Uložená úloha má platnost nejvýše 24 hodin. Nová práce nebo změna úlohy čekání ruší. Po nejasném výsledku se odeslání neopakuje. Reset vyžaduje ruční potvrzení.

Stav přenosu do Home Assistantu lze sledovat nastavením ACCOUNT_MONITOR_HA_STATUS na místní soubor JSON s poli at (čas ISO), delivery (ok) a monitor_online (true). Kontrola čte pouze stav přenosu.

## Account Monitor 0.3.6

Pokud monitor nemůže přečíst platný výběr účtů, ukáže červené upozornění a zablokuje zapnutí automatiky i přes místní rozhraní. Dříve zapnutou automatiku lze vypnout. Při nečitelném souboru jsou kontroly všech karet pozastavené. Opravte soubor `automatic-accounts.json` a restartujte monitor. Při chybějícím souboru zůstává výchozí výběr dané edice.

Instalátor před kopírováním i po něm ověří úplnost a kontrolní součty souborů pomocníka. Před spuštěním instalátoru porovnejte také SHA256 staženého archivu s údajem u vydání.

## Account Monitor 0.3.5

Automatické přepínání lze omezit na vybrané karty. V datové složce monitoru vedle souboru `accounts.json` lze vytvořit soubor `automatic-accounts.json` s obsahem `{"allowedIds":[1,2]}`. Změna se načte při restartu monitoru. Bez souboru se používají karty 1 až 4. Seznam musí obsahovat dvě až čtyři různá celá čísla od 1 do 4. Při chybě čtení nebo neplatném nastavení se automatický přechod neprovede.

Zdroj i cíl musí být ve výběru. Když není dostupná povolená náhrada, automatika čeká. Skrytí karty v prohlížeči mění pouze zobrazení. Ruční volba účtu a kontroly limitů zůstávají dostupné pro všechny karty. Zapnutí a vypnutí automatiky ani výměna adresy na kartě nemění seznam povolených čísel.

Před přepnutím se znovu ověří cesta běžící aplikace, i když se od startu monitoru aktualizovala. Po zavření okna monitor několikrát ověří, že procesy Codexu doběhly. Při nejasném výsledku samostatného přepnutí bez chatu porovná uložený plán se skutečně aktivním účtem. Původní účet znamená neprovedené přepnutí. Cílový účet lze potvrdit až ve fázi změny přihlášení. Kontrola nemění účet, nespouští aplikaci ani neposílá zprávy. Pokud identitu nelze ověřit, plán zůstane uložený.

## Account Monitor 0.3.3

Při pomalém připojení běžícího Codexu monitor ještě jednou vyčká na spojení. Pokud se účet už změnil, odesílání pokračování nezačalo a v původním chatu už mezitím proběhla nová práce, monitor po ověření účtu uzavře starý požadavek bez další zprávy. Pro ověřený účet s neodeslaným pokračováním lze zvolit Dokončit bez zprávy. Při nejistém odeslání zůstane ochrana proti opakování aktivní. Automatika se sama nezapíná.

## Account Monitor 0.3.2

Po najetí myší nebo při výběru klávesnicí se dostupné tlačítko pro přepnutí účtu zvýrazní modře s bílým textem. Zelené tlačítko automatiky znamená, že je zapnutá, červené znamená vypnutou automatiku. Text tlačítka popisuje akci po kliknutí.

## Account Monitor 0.3.1

Při přepnutí bez chatu se Codex spustí bez odkazu na vlákno. Pokud se aplikaci nepodaří otevřít, monitor po krátké prodlevě znovu ověří, zda běží, a může ji ještě jednou spustit. Rozběhnutou aplikaci pod správným účtem rozpozná i po ručním otevření. Potvrdí pouze přechod bez chatu, u kterého už byla změna účtu provedena. Neodesílá přitom žádnou zprávu. Při další aktualizaci se nečinná stránka přehledu sama načte znovu.

## Account Monitor 0.3.0

Ruční volba bez rozpracované úlohy přepne pouze účet. Před zavřením aplikace se kontroluje cílový limit a původní úloha. Po návratu se ověřuje konkrétní pokračování podle potvrzení od aplikace. Při výpadku ověřování se opakuje jen čtení stavu. Při nejasném výsledku se zpráva znovu neposílá. Běžné kontroly a automatické přepínání nikdy neuplatňují reset.

Při poklesu na 10 % se zobrazí připravené účty. Po více než 24 hodinách neúspěšných kontrol karta doporučí ověření přihlášení. Skrytí karty mění pouze zobrazení.

Pro čistou instalaci použijte soubor Windows x64 ZIP a spusťte Install.ps1. Při aktualizaci nejprve zálohujte instalaci a zachovejte místní nastavení. Instalátor existující složku nepřepíše. Do instalačního archivu nepatří nastavení adaptéru konkrétního počítače.

## 0.2.27 - ruční přepnutí bez rozpracovaného chatu

Pokud jsou načtené chaty dokončené nebo prázdné, ruční tlačítko změní pouze účet. Neodešle pokračování a výsledek to výslovně uvede. Před zavřením desktopu se znovu ověřují úlohy, fronty a čekající schválení. Nedokončený přechod bez pokračování lze obnovit ze stejného uloženého plánu. Automatika nadále vyžaduje doloženou nedokončenou úlohu; samotné vyčerpání není důkazem, který dokončený chat znovu spustit.

## 0.2.26 - propojení s aktuálním desktopem

Monitor podporuje současný Codex desktop pomocí místního adaptéru `CodexMonitorRelay`. Adaptér předává původní komunikaci aplikace beze změny a zpřístupňuje monitoru pouze čtení stavu a jediné ověřené pokračování vybraného chatu. Potvrzení úspěchu vyžaduje nový běžící nebo dokončený tah a správný účet. Nejasné odeslání se neopakuje.

Dočasné nečinné chaty a nové prázdné chaty už nezpůsobují ztrátu přehledu ostatních úloh. Běžící dočasná úloha, souběžná práce, čekající zprávy nebo schválení nadále přepnutí blokují. Přenos používá výslovně UTF-8. Připravenost se odvozuje od skutečné odpovědi inicializace desktopu.

Pro tuto integrační cestu po sestavení spusťte `scripts/Configure-DesktopRelay.ps1` s režimem `Enable` a parametry `NativeExecutable` (původní codex.exe dodaný aplikací), `DesktopExecutable` (ChatGPT.exe), `CodexHome` a `BackupDirectory` (místní záloha nastavení). Všechny cesty musí odpovídat konkrétní instalaci. Skript ověří integritu adaptéru, zazálohuje původní nastavení a nastaví uživatelské `CODEX_CLI_PATH`. Změna se projeví při příštím spuštění desktopu; již běžící aplikaci skript neukončuje. Režim `Disable` se stejnou zálohou obnoví původní nastavení. Po aktualizaci desktopu ověřte aktuální cesty. Konfigurace adaptéru a provozní data zůstávají místní a nepatří do distribuce.

Sestavení spouští regresní testy protokolu, přihlášení, pokračování a adaptéru. Testy ověřují i dlouhý text s diakritikou při jiné systémové znakové sadě, prázdné a dočasné chaty, souběh, fronty a ochranu proti duplicitnímu pokračování. Automatika ani kontrola limitů nečerpají resetovací kredity. Syntetické testy samy nejsou důkazem skutečného přechodu mezi účty.

## Aktualizace 5. listopadu 2026

- Předplatné má jednoduchou vodorovnou čáru: plná délka představuje 31 dní, 15 dní přibližně polovinu. Po vypršení je prázdná; neznámé datum se nezobrazuje jako ověřená platnost.
- Zelený puntík připojeného účtu má při potvrzeném vyčerpání limitu výraznou červenou auru. Neznámý nebo zastaralý stav se nadále posuzuje samostatně.
- Kruhové odpočty a zbývající limity jsou nad předplatným. Ovládání obnovy údajů, automatiky a ručního přepnutí je nahoře.
- Pravidelná kontrola ani automatika samovolně nespotřebují uložený reset. Automatika vybírá ověřený účet s volným limitem; reset vyžaduje výslovné potvrzení konkrétního účtu a ověřené vyčerpání týdenního limitu. Reset aktivního účtu se potvrzuje v Codexu.
- Přehled zobrazuje dostupný počet resetů, známé vypršení a doložené poslední použití. Podpora rozhraní je doplněna také v serveru a pomocníkovi.
- Přepínání zachovává kontrolu aktuálního chatu, čekajících schválení, souběžné práce a neověřených přechodů. Výpadek seznamu chatů nezahodí pozorovaný tah; ochrana proti opakování se vztahuje na konkrétní tah a limit.
- Změna e-mailu na kartě ověřuje identitu, zálohuje konfiguraci a vypíná automatiku do nové kontroly. Hostitel umí načíst novou konfiguraci.
- Veřejná distribuce používá prázdné karty a oddělený port. Přihlašovací údaje, provozní stav a osobní data nejsou součástí změny.

Ověření při uložení 5. listopadu 2026: veřejná sada 145/145 testů, privátní sada 139/139 testů; sestavení veřejného pomocníka dokončeno bez chyb a upozornění. Testy používají syntetické účty. Vzhled a aktuální stav byly ověřeny v místním přehledu. To samo nedokládá úspěšné nové automatické přepnutí účtu s pokračováním chatu.

## Oprava pripravy chatu bez nazvu / unnamed chat preparation

CZ: Opraveno selhani SwitchTitle.Stamp pred zmenou uctu. Prepinani zachova presny overeny identifikator chatu a puvodni nazev, vcetne chybejiciho nazvu. Nazev se neopatruje datem ani nemení. Blokace nejednoznacne ulohy a cekajiciho schvaleni zustavaji. Regrese pouziva synteticky backend; skutecne predani touto verzi zatim neni overene.

EN: Fixed SwitchTitle.Stamp failure before account application. Preparation preserves the verified thread ID and original title, including absent titles, without timestamping or renaming. Ambiguous work and pending approvals remain blocked. Regression coverage uses a synthetic backend; a live handoff with this version is not yet verified.

## 0.2.20 - spolehlive kliknuti pri obnovovani prehledu / reliable clicks during polling

CZ: Pravidelna obnova uz nevymeni tlacitko mezi stisknutim a uvolnenim mysi nebo klavesy. Prave odesilany pozadavek blokuje druhy klik a jeho stav i pripadna chyba zustanou viditelne. Prehled obsahuje ikonu se ctyrmi body a ctyri karty vedle sebe. Regrese pouzivaji pouze synteticke ucty. Toto vydani nedoklada nove skutecne prepnuti uctu ani dlouhodobou stabilitu prihlaseni. Nejednoznacny rozpracovany chat nadale blokuje prepnuti s pokracovanim.

EN: Polling no longer replaces a button between pointer/key press and release. An in-flight request prevents duplicate clicks, and progress or errors remain visible. The dashboard includes a four-dot favicon and four side-by-side account cards. Regressions use synthetic accounts only. This release does not establish a new live account handoff or long-term login stability. Ambiguous current work still blocks switching with continuation.

# Přehled účtů Codex 0.2.20

Místní přehled limitů čtyř účtů, kruhový odpočet do očekávané obnovy, údaje o platnosti předplatného a volitelné automatické přepínání. Nezávislý komunitní projekt pro Windows.

## Spuštění

Požadavky: Windows, Codex desktop a místní CLI, Node.js 20+, PowerShell 7 a .NET SDK 10.0.4xx pro sestavení pomocníka.

Veřejná edice začíná čtyřmi prázdnými kartami. Na kartě zvol Nastavit účet, zadej vlastní adresu a poté zvol Připojit účet. Vlastní seznam má přednost v místním souboru accounts.json v datové složce; obsahuje objekt s polem accounts se čtyřmi různými adresami. Při zastaveném monitoru lze adresu nahradit nebo účty přeskládat. Verze 0.2.7 nejprve zálohuje původní stav do místní složky backups, zachová historii podle identity a nový účet založí bez starých limitů. Automatika se při změně seznamu vypne. Vyřazené přihlášení zůstává chráněné místně pro případ návratu, ale účet se nekontroluje ani nenabízí k přepnutí. Nedokončený přechod nejprve dokončete s původním seznamem. Provozní data jsou v %LOCALAPPDATA%\CodexAccountMonitor. Přihlašovací údaje součástí zdrojů nejsou.

Spusťte bridge/Build.ps1, potom Install.ps1 a Spustit-prehled.cmd. Zdrojový ZIP neobsahuje sestavené binární soubory; sestavení je nutné. Skript ověřuje otisk připnutých zdrojů codex-switch a spouští 20 regresních kontrol. Přehled: http://127.0.0.1:55163. Účty se připojují oficiálním přihlášením v prohlížeči.

## Přehled a přepínání

Procenta ukazují zbývající zahrnutý limit. Kruhová výseč ubývá podle času do očekávané obnovy pětihodinového nebo týdenního okna. Zastaralé údaje jsou šedé; uplynutí odpočtu samo nepotvrzuje dostupnost. Historie zaznamenává zjištění vyčerpání, nikoli přesný okamžik vzniku. Další modelové limity se neporovnávají.

Sekce Předplatné ukazuje tarif, údaj z přihlášení o platnosti a čas jeho posledního ověření. Nejde o expiraci přístupového tokenu. Datum příští platby ani automatické prodloužení se neodvozuje; není-li ověřené, přehled to výslovně uvádí.

Ruční přepnutí se spouští tlačítkem Přepnout a pokračovat. Chat už není potřeba vybírat: přehled automaticky rozpozná právě běžící místní chat, případně poslední jednoznačně rozpracovaný chat po přerušení. Staré uložené volby nemají přednost. Pokud současně běží více chatů nebo některý čeká na odpověď, přepnutí vyčká. Dokončená práce se sama znovu nespouští.

Volitelná automatika se zapíná samostatně v přehledu a kontroluje stav každých 30 sekund. Po potvrzeném vyčerpání aktuálního účtu vybírá připojený účet s největší rezervou. Staré údaje a nedokončený přechod automatiku blokují. Při neověřeném výsledku se vypne. Placené kredity se nenakupují ani nezapínají.

Uložený reset se čerpá pouze po výslovném potvrzení konkrétního účtu při ověřeném vyčerpání týdenního limitu. Samotná automatika ani Obnovit údaje jej nespotřebují. Výsledek použití se ověřuje novým načtením limitů.

Přepnutí krátce zavře všechna okna Codexu, změní přihlášení a obnoví rozpracované místní chaty. Ovlivní také klienty sdílející stejné přihlášení. Názvy zůstávají zachované. Dokončené chaty se znovu nespouštějí. Nejasný výsledek odeslání pokračování se automaticky neopakuje. Nedokončený přechod je možné ručně obnovit; zahození je dovoleno pouze před změnou účtu a bez neověřeného odeslání.

## Provoz a soukromí

Úloha Windows spouští monitor po přihlášení uživatele a obnovuje hostitele po výpadku. Používá běžná práva bez uloženého hesla. Při vypnutém nebo odhlášeném počítači monitor nepracuje. Čerstvost dat je 10 minut. Běžná kontrola bez zapnuté automatiky běží po pěti minutách. Otevřená stránka obnoví místní oprávnění po restartu serveru.

DPAPI trezor, přístupy, provozní stav, databáze a logy zůstávají pouze místně. Nepřidávejte je do GitHubu ani hlášení chyb. MCP nástroje account_overview a refresh_limits pouze čtou a obnovují údaje; přepínání ovládá místní přehled. ACCOUNT_MONITOR_DATA, ACCOUNT_MONITOR_PORT a ACCOUNT_MONITOR_CODEX upravují datovou složku, port a cestu k CLI.

## Ověření a omezení

Tato verze obsahuje opravy cíleného zavírání desktopu, nezávislého hostitele a obnovy spojení při otevírání více chatů. Testy a zbývající omezení jsou v OVERENI.md. Úplné ověření automatického spouštěče při skutečném vyčerpání zůstává otevřené; tato verze netvrdí, že byly odstraněny všechny možné chyby.

Testy: npm test. Původ knihoven a licence: THIRD_PARTY_NOTICES.md a bridge/LICENSE-codex-switch.txt. Oficiální popis App Serveru: https://learn.chatgpt.com/docs/app-server.
## Místní oprava 0.2.8

Aktivní přihlašovací relaci obnovuje pouze Codex. Přehled čte limity pevným GET požadavkem na oficiální usage endpoint a nepředává kopii obnovovacího tokenu dalšímu procesu. Neaktivní účty nadále obnovuje pomocník, se zachováním nejnovějších údajů v chráněném trezoru. Dočasná chyba kontroly ani samostatná odpověď 401 nejsou označovány jako potvrzeně neplatná relace. Nové přihlášení je požadováno pouze při potvrzeném terminálním selhání obnovovacího tokenu.

## 0.2.14 — zachování vybraného chatu / preserve selected chat

CZ: Výpadek seznamu již nepřepne volbu na jiný chat. Nedostupný výběr zůstává zachován a odeslání je blokováno, dokud se chat nevrátí nebo uživatel nezvolí jiný. Sjednoceno číslo verze v přehledu, pluginu a pomocníkovi. Ověřeno třemi regresními testy a testem skutečného prohlížeče proti syntetickému API. Toto vydání neřeší opakované odhlašování a nedokládá živé předání účtu s pokračováním.

EN: A temporary thread-list gap no longer changes the selected thread. An unavailable selection is retained and sending is blocked until the thread returns or the user explicitly selects another one. Dashboard, plugin and helper versions are aligned. Verified by three regression tests and a real-browser test against a synthetic API. This release does not resolve recurring sign-outs or establish successful live account handoff and continuation.

## 0.2.19 - filtrovana historie rozhodnuti automatiky

Dashboard zobrazuje poslednich dvanact bezpecne filtrovanych rozhodnuti automatiky. U kazdeho je duvod, stav spojeni a pocty uloh; nezobrazuji se nazvy, texty chatu, tokeny ani prihlasovaci udaje. Tato historie pomaha rozlisit cekani na overeni, blokaci soubehem, nejednoznacny chat a skutecne zahajeny prechod.

English: Version 0.2.19 adds an allowlisted automation-decision history to the dashboard. It shows the reason, connection state and task counts without chat titles, chat text, tokens or credentials, making skipped and started automatic switches auditable.

## 0.2.17 - cekani na limit a presnejsi obnoveni prihlaseni

- Automatika uchova konkretni cekajici tah az 24 hodin, pokud je ucet stale vycerpany. Novy tah, dokonceni, zmena uctu nebo limitoveho okna cekani zrusi. Dalsi aktivni chat zustava prekazkou prepnuti.
- Povinne vybirani chatu bylo odstraneno. Rucni prepnuti i automatika pouzivaji stejny aktualni stav rozpracovaneho chatu; stara ulozena volba se ignoruje. Nova prace v jinem chatu zrusi cekani na puvodni chat. Pri nejednoznacnem stavu se nic neodesila.
- Overovani pokracovani snese docasne chybejici historii s celkovou rezervou 30 sekund. Odeslani zpravy se neopakuje. Skutecny neuspesny tah, zmena identity a cekajici schvaleni zustavaji samostatnymi vysledky.
- Obecne odmitnuti pristupoveho tokenu se nezamenuje za prokazane odmitnuti obnovovaciho tokenu. Pomocnik uchovava jen povolene kody chyb; puvodni texty serveru ani prihlasovaci udaje se neloguji.
- Pouze stare terminalni zaznamy bez zachovaneho duvodu dostanou jednorazove nove posouzeni. Dolozene odmitnuti obnovovaciho tokenu zastavi dalsi obnovy a vyzaduje nove prihlaseni.
- Nejde o zaruku trvaleho prihlaseni. Vzdalenou sluzbou zrusene opravneni nelze obnovit bez uzivatele; testy odlisujeme od skutecneho automatickeho predani v provozu.

English: Version 0.2.17 removes the required chat picker. Manual and automatic switching resolve the current unfinished task from the same live snapshot, ignoring legacy pinned selections. An exact pending continuation survives quota waits and is cancelled by newer work in another chat. Multiple running tasks, pending user input and uncertain chronology remain guarded. A shared 30-second snapshot-gap budget improves verification without resending messages. Authentication distinguishes access-token failures from confirmed refresh-grant rejection and preserves only allowlisted error codes. Ambiguous legacy rejection records receive one persisted re-evaluation. Confirmed invalid grants stay blocked. Current reset behavior is described in the update dated 5 November 2026: explicit confirmation is required. This release does not promise permanent sign-in or treat simulated tests as live handoff proof.


## Podpora vývoje / Support development

Pokud vám projekt pomáhá, můžete dobrovolně podpořit jeho další vývoj a údržbu
na [Buy Me a Coffee](https://buymeacoffee.com/kojakcio). Příspěvek není podmínkou používání.

If this project helps you, you can optionally support its continued development
and maintenance on [Buy Me a Coffee](https://buymeacoffee.com/kojakcio).
Contributions are not required to use the project.

## 0.2.28

Automatika rozpozná konkrétní tah, který za jejího sledování selhal kvůli vyčerpání limitu na stále stejném účtu. Tento důkaz může použít i při nedostupné samostatné kontrole zdrojového účtu. Cílový účet musí mít čerstvě ověřený volný limit. Staré chyby, změna účtu, novější práce ani neodeslaný text nejsou pokynem k pokračování. Stejný tah se pod stejným zdrojovým účtem odesílá nejvýše jednou i po změně zdroje důkazu. Resetovací kredity automatika nečerpá.
