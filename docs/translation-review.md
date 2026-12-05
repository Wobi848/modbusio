# Reviewing the French, Italian and Spanish texts

French, Italian and Spanish are drafts. A new language enters the menu only after someone from the
trade has read it (AGENTS.md, *Languages*); until then it opens with `?lang=` and is not listed in
`LANGUAGES` in `web/i18n.js`. This page is for the maintainer, who prepares the sheet and
takes the result back, and for the reviewer, who reads and corrects it.

## For the reviewer

**See the program in your language.** Start modbusio (`cargo run`, or the program you were given)
and open the address it prints with `?lang=` added: `http://127.0.0.1:8082/?lang=fr`
(`it`, `es`). Walk through the areas in the tabs, open a device from a simulator, the help (`?`)
and a writing dialog, and see how the words read in place. The sheet shows the text, but not how
long it is in a button.

**Work in the sheet.** It is a CSV file: open it in Excel or LibreOffice (semicolon-separated,
UTF-8). One row per text:

| Column | Meaning |
|---|---|
| Key | Name of the text in the program. Do not change it. |
| Where shown | The part of the interface that uses it. |
| Keep | Placeholders in the text such as `{n}`, `{name}`, `$1`, `{btn:search.start}`. |
| English, German | The source texts. English is the original. |
| Draft (fr) | The current French (Italian, Spanish) text. |
| Correction | Your text, **the complete text**, only where the draft should change. Leave it empty otherwise. |
| Comment | Anything the program cannot take over: a doubt, a question, a better term for the whole program. |

Keep what is in the column *Keep* exactly as written, in any position of the sentence you need:
`{n}` is replaced by a number, `{name}` by a name, `$1` by a part of a server message, `{btn:key}`
by the name of a button. The program refuses a correction that drops or adds one.

**What to look for**

- The words of the trade, as a technician on a site would say them. A literal translation that nobody
  uses is wrong even if it is correct.
- **Modbus names stay as in the standard**: *Holding Register*, *Input Register*, *Coil*, *Discrete
  Input*, function names, exception codes and `Read Device Identification` are not translated
  where the trade uses them in English or in the standard's own wording. Where the trade has a
  settled term (for example *registre de maintien*), use it, and put it in the glossary below.
- Units (`°C`, `kW`, `ms`, `s`) and the number format: the program formats numbers by locale; the
  decimal sign is not part of the sheet.
- The same word for the same thing everywhere. The glossary below shows the most important terms
  of the draft; if you change one, change it in every row it appears in (search the sheet).
- Buttons are short and name the task (*Write*, not *Writing of the value*). A long text does not fit a
  phone screen; keep it about as long as the English.
- Politeness: the program speaks to the user the way a manual of the trade does.
- The help guides (keys starting with `help:`) are a sequence of steps; each step names buttons
  with `{btn:…}`, which the program replaces by the button's own text in your language. So correct
  the button texts first.

**Return it** by saving the sheet as CSV in UTF-8 (semicolon or comma) and sending it to the
maintainer. In Excel choose *Save as* → **CSV UTF-8 (comma delimited)**; the plain *CSV* and
*Unicode text* entries lose the accented letters or the format, and the program refuses them. Do
not change the first row or the column order, and keep one row per key.

## For the maintainer

1. Make the sheet for one language, from the repository:

   ```sh
   node tools/review-sheet.mjs fr          # writes review-fr.csv; use it or es for the others
   ```

   `--out file.csv` chooses another name. No dependencies beyond Node. The sheet holds the
   interface (`web/lang/<lang>.js`: texts, server notes, translated errors, error names) and the
   help guides (`web/help/<lang>.js`). Send it with a link to this page and the address with `?lang=`.

2. Take the returned sheet back:

   ```sh
   node tools/review-sheet.mjs --apply review-fr.csv
   ```

   Only rows with a *Correction* are written, into the draft's own string; layout, comments and the
   other texts of the file stay. A correction that drops or adds a placeholder of the English text, a
   key that does not exist or is corrected in two rows, or a correction with unreadable letters (a
   sheet not saved as UTF-8) is refused with the key named, and then **nothing is written**; ask the
   reviewer or fix the row. The tool does not check that the file is unchanged since the sheet was made: apply
   a sheet before anyone else edits the language.

3. Read `git diff`, add the *Comment* column's remarks that need a decision, then run
   `node --test tests/web/*.test.js` (it checks that every key and placeholder is in every
   language and that the help names only existing buttons) and the browser tests
   (skill `browser-tests`).

4. Only when the reviewer says the language is ready: add it to `LANGUAGES` in `web/i18n.js`,
   change the draft notes in the file's first comment, in `docs/manual.md` and in `README.md`, and
   write the new language in `CHANGELOG.md` under *Unreleased*. Until then the languages stay out
   of the menu.

## Glossary of the draft

The thirty terms that matter most, as the draft has them today (taken from the language files by
key; the sheet has the rest). Check these first.

| English | German | French | Italian | Spanish | Key |
|---|---|---|---|---|---|
| Devices | Geräte | Appareils | Apparecchi | Equipos | `tab.workspace` |
| Registers | Register | Registres | Registri | Registros | `tab.explorer` |
| Profiles | Profile | Profils | Profili | Perfiles | `tab.profiles` |
| Watch list | Beobachten | Surveillance | Osservazione | Vigilancia | `tab.watch` |
| Recording | Aufzeichnung | Enregistrement | Registrazione | Registro en el tiempo | `tab.recording` |
| Changed by you | Von dir geändert | Modifié par vous | Modificato da te | Cambiado por ti | `tab.changed` |
| Site | Anlage | Installation | Impianto | Instalación | `side.site` |
| Gateway | Gateway | Passerelle | Gateway | Pasarela | `gw.name` |
| Search | Suchen | Chercher | Cerca | Buscar | `search.start` |
| Network adapter | Netzwerkadapter | Carte réseau | Scheda di rete | Adaptador de red | `search.adapter` |
| Plant subnet | Subnetz der Anlage | Sous-réseau de l'installation | Sottorete dell'impianto | Subred de la instalación | `search.subnet` |
| RTU over TCP (transparent) | RTU über TCP (transparent) | RTU sur TCP (transparent) | RTU su TCP (trasparente) | RTU sobre TCP (transparente) | `search.rtuOverTcp` |
| Read points | Datenpunkte lesen | Lire les points | Leggi i punti | Leer puntos | `dev.read` |
| Explore registers | Register erkunden | Explorer les registres | Esplora i registri | Explorar registros | `dev.explore` |
| Word order | Wortreihenfolge | Ordre des mots | Ordine delle parole | Orden de palabras | `ex.order` |
| Scale register | Skalierungsregister | Registre d'échelle | Registro di scala | Registro de escala | `pt.scaleRegister` |
| Offset | Offset | Décalage | Offset | Desplazamiento | `pt.offset` |
| Unit | Einheit | Unité | Unità | Unidad | `pt.unit` |
| Decimals | Nachkommastellen | Décimales | Decimali | Decimales | `pt.decimals` |
| Area | Bereich | Zone | Area | Área | `ex.area` |
| Points | Datenpunkte | Points | Punti | Puntos | `prof.points` |
| Unlock writing | Schreiben freischalten | Déverrouiller l'écriture | Sblocca la scrittura | Desbloquear la escritura | `unlock.allow` |
| Write | Schreiben | Écrire | Scrivi | Escribir | `write.do` |
| Lowest value | Kleinster Wert | Plus petite valeur | Valore minimo | Valor mínimo | `pt.min` |
| Highest value | Grösster Wert | Plus grande valeur | Valore massimo | Valor máximo | `pt.max` |
| May be written | Darf geschrieben werden | Peut être écrit | Può essere scritto | Se puede escribir | `pt.writable` |
| no answer | keine Antwort | pas de réponse | nessuna risposta | sin respuesta | `codes:timeout` |
| CRC error | CRC-Fehler | erreur CRC | errore CRC | error CRC | `codes:crc` |
| no data at this address | keine Daten an dieser Adresse | pas de données à cette adresse | nessun dato a questo indirizzo | sin datos en esta dirección | `codes:exception_02` |
| device busy | Gerät beschäftigt | appareil occupé | apparecchio occupato | equipo ocupado | `codes:exception_06` |
