---
name: skryba-import
description: Bring existing writing into a Skryba library from a Git repository of Markdown files, an Apple Journal export or a OneNote notebook, or check what a source contains and how much of it the library already holds. Use when asked to import, migrate, re-import or survey texts for Skryba. Excludes exporting from Skryba and changes to the importers' code.
---

# Importing texts into Skryba

The importers live in `apps/server/src/import/` and run through
`pnpm run import <git|apple-journal|onenote> <source> --data <data dir>` (see the
header of `apps/server/scripts/import.ts` and the README for every option). A
repeated import of an unchanged source adds nothing. The Apple Journal and
OneNote imports match entries against the current library. The Git import
recognises its earlier run by source name (the repository's directory name
unless `--source-id` is given), file path and title, so a copy under another
directory name or a changed `#` title creates the texts a second time: repeat
it with the `--source-id` of the first run.

The texts are the author's private writing: report counts, titles-level
structure and date ranges, never page bodies, and keep working copies in a
private temporary directory that you delete afterwards.

## Order of work

1. **Survey first.** Before proposing anything, count what the source holds per
   section: pages, words, date range, attachments. Say which parts look like the
   author's own writing and which are copied material, tables or notes that do
   not belong in a writing library. Importing is the author's decision per part.
2. **Rehearse on a copy.** The import script refuses to run while the server
   uses the data directory, and the first run should not touch live data anyway.
   Copy the database with `node:sqlite` `backup()` into a private directory and
   run the import there with `--dry-run`. Every import says how many texts are
   new and how many new events a real run would write. Git adds how many texts
   the library already holds and warns when a new text has the collection and
   title of an existing one. Apple Journal adds new versions of existing texts,
   unchanged and empty entries. OneNote adds pages already present, empty pages
   and one line per target collection.
3. **Propose the mapping** of sections to collections (book, journal or loose
   collection) with those numbers, and wait for the author's choice.
4. **Real import**, only with approval: take a backup, stop the server, run the
   same command with `--dry-run` against the live directory and compare the
   numbers with the rehearsal, run it for real, restore file ownership to the
   service user (the script runs as the invoking user and leaves new files owned
   by it), start the server and check `/healthz`. Use a shell `trap` so that
   ownership and the service are restored even when a step fails. An import
   that prints `odrzucono` lines exits with status 1 after writing everything
   else; fix the cause and run the same command again to complete it.
5. **Clean up** every copy of the source and of the database.

**Times added by a repeat.** Imports made before 0.34.0 kept the day but not
the time. Running the same import again (same source, same options, same
`--source-id`) creates nothing and adds the time to texts that lack one, as
`work.updated` events; the report counts them ("Teksty już obecne, które
dostają godzinę …"). It leaves alone a text whose date the author has changed
since, and a time the author removed afterwards does not come back. The same
rehearsal applies: a copy of the database, `--dry-run`, then the real run with
the server stopped. For a Git source the day may move by one where the first
commit was made around midnight; count those in the rehearsal and say so.

"Already present" means an earlier run of the same import, or a text with the
same date and title and a similar body. To judge overlap with texts that arrived
by another route, compare normalized five-word sequences of each page against
the whole library; a page is in the library when at least half of its sequences
are found.

## Source notes

**Git repository.** History of commits becomes history of versions. `--split`
turns `##` headings of a file into separate texts; `--book` makes a collection a
book with chapters in file-name order. Names compare character by character, so
"10." comes before "2."; the outline can be reordered in the app afterwards.
A current file that is not UTF-8 stops the import and is named; older versions
in another encoding are imported with replacement characters and listed.
A text gets the day and the time of its first commit as the author's clock
showed them (the author date with its own offset), so a commit made a quarter
past midnight belongs to the new day. Commits recorded with a zero offset (a
hosting site's web editor) are read as UTC unless `--zone <IANA zone>` says
where the author was; survey the offsets first
(`git log --format=%ad --date=format:%z | sort | uniq -c`) and ask the owner
when zero is among them. A split section with a date in its heading takes its
time from the first line of its body when that line is only a time ("05:40"):
such entries were often committed years after they were written.

**Apple Journal.** The export of the whole app does not record which journal an
entry belonged to. Export each journal separately and import it with
`--shelf <name> --assign`: entries already in the library are moved, not
duplicated. Entry times are not exported, so imported entries carry only a date.
An export text that was imported before never comes back as a new version, so a
repeat does not put it over corrections made in the app since.

**OneNote.** Section files downloaded from OneDrive are in the packaged
FSSHTTPB format, which the desktop-format parsers cannot read. Convert the
notebook with [one2html](https://github.com/msiemens/one2html) (pass the
notebook's `.onetoc2`), then import the output directory. Each section becomes
a journal named after it; `--shelf "Section=Collection"` reroutes or merges
sections, `--collection` marks a target as a loose collection, `--skip` drops a
section and `--page "Title"` limits the run to chosen pages. A page gets the
date and the time of its creation from the line under its title.

- Password-protected sections are encrypted: the converter fails on them and a
  raw scan finds no text. Report them as unreadable and leave them alone.
- The converter does not extract embedded images; attached files (PDF) are
  written next to the pages and are not imported.
- A notebook's recycle bin is a separate `.onetoc2`; deleted pages may not
  convert at all.
- When downloading with rclone, OneNote files appear only with
  `--onedrive-expose-onenote-files`, their checksums do not match
  (`--ignore-checksum`), and a notebook may have to be copied through its parent
  directory with `--include "<notebook>/**"`.
- Running a downloaded converter binary on private notes needs the owner's
  consent; verify the release checksum and run it without network access.

After an import, check that no formatting debris reached the library, for
example emphasis marks in the middle of a word, by counting matches of
`\p{L}\*{2,}\p{L}` over the imported texts.
