# Backlog

**Open items only, one line each.** A finished item is DELETED. Git and the decision log (in the vault)
are the history. Past ~20 items is a signal about scope, not a reason for headings.

- [ ] Live-test copilot skills and editing in Obsidian: `/consolidate-my-notes` in a meetings folder, `/brief`, `/actions folder`, `/tidy` on a selection, typing during a run, ↺ and Restore, a transcript edit refused.
- [ ] Verify the recorder in Obsidian on the cut code: live capture (mic + Core Audio tap), the card UI, Resume, the silent-capture alarm (both sides zeros for 5 s). The server half passed through the API on 2026-09-22 (stereo Me/Them, summary, apply-move, append, retry, silent refusal, copilot).
- [ ] Tell remote speakers apart (Speaker 1, Speaker 2): a voice-clustering model on the system channel, replacing `speakers.label_tokens`. Test with a panel podcast played as system audio.
- [ ] In-room meetings on one microphone: the same model on the mic channel; "which cluster is me" needs an enrollment or a rename on the card. Test with a podcast played out of the speakers into the mic.
- [ ] The recorder's facts call resolves a bare image name with no note path, so an ambiguous one (`paste-001.png` ×5 in the vault) can be another note's; pass the note's path to `note_images.load`.
- [ ] 11 orphaned transcript caches in `Attachments/_incoming` (`slim status`); two hold words no note has (2026-08-27, 2026-09-10). Owner decides: file or delete.
- [ ] "Record this?" when a call starts, as Notion does: poll Core Audio for another process running mic input (`kAudioProcessPropertyIsRunningInput` + `BundleID`, macOS 14.4+; probed OK 2026-09-29) and offer one click. No model, no listening; needs a tiny native helper and must ignore SLIM's own capture.
- [ ] `slim mask --audio`: re-transcribe old recordings for word times and silence their secret spans; today `slim mask` is text only, so `pii_partial: [audio]` stays on a note.
- [ ] The plugin's meeting-note parser takes the FIRST `## Transcript` heading and the server the LAST; make them agree.
- [ ] `note.replace_review_sections` (the review card's apply) rebuilds a recording's head and drops owner text between sections of a legacy or hand-edited note; splice like `slim mask`.
- [ ] `slim mask <path>` typed in another Unicode normalisation form than the disk's reports FileNotFoundError (fails safe; `--all` still reaches the note).
- [ ] Masking leaves alone the titles and file names of recordings filed before it, and live captions (on screen only, never saved).
- [ ] Owner to decide after living with it: keep or switch off the cue-free spaced 3-2-4 SSN shape (`pii_detect.SSN_SPACED_CUE_FREE`).
- [ ] `slim mask` does not reach saved chats or the copilot's pre-edit copies under the data dir; mask or purge them.
- [ ] A listed answer given in another order than asked binds by position: "zip and account number?" ⏎ "48213377 and 10001" masks the zip and leaves the account.
- [ ] A cue noun followed by balance/type/holder is read as the cue: "What's your account balance?" ⏎ "1234567." is masked as an account.
- [ ] A card's 3-digit security code is not a masked class.
- [ ] Masking's context rules (`pii_detect.py`, cue binding) miss rarer phrasings, most of all in answers to a question that asks for two things. Measured 2026-11-18 (`scripts/pii_compare`): a GLiNER PII tagger is worse than the rules on every set; the local model masks more of the rare phrasings (171–177 of 182 against 143) but damages 36 of 306 ordinary sentences against 10, so the rules stay and take no new cases. Untested lead: accept the model's mask only when a cue word is in the same or the previous turn.
- [ ] Verify facts in Obsidian: clicking a fact opens and marks its transcript words, the hidden provenance properties, a task's checkbox surviving a card edit (all tested on fakes only).
- [ ] Facts point at transcript words, not at a time: transcripts carry no timestamps. Jump-to-audio needs word times kept in the note.
- [ ] Link a meeting to the earlier ones with the same person; today `find_notes person=` answers it on demand.
- [ ] Measure the copilot under pushback (answers from a debrief, skips a reread, concedes unchecked) with eval cases before designing any fix.
- [ ] `slim facts --backfill` retries a recording the model found nothing in on every run; a whole read of a recording shows the facts' quote comments to the copilot.
