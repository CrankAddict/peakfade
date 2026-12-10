// Round 5 part 2a: the English this round changed on the screens, new to old, for the tests that compare pages
// with an earlier round's digests. Undoing exactly these words, and putting back the removed "Do you feel powerful?"
// hint (134e), gives the earlier bytes. Each new wording below appears on no page before this round.
const WORDS=[
  // 134c: Mood and Energy, in the Recap lines first, then the names.
  [/Mood wasn('|&#39;)t recorded/g,'How you felt wasn$1t recorded'],
  ['Mood was ','Felt '],['mood was ','felt '],['Energy was ','Readiness was '],['energy was ','readiness was '],
  [/\bMood\b/g,'Feel'],[/\bEnergy\b/g,'Readiness'],
  // 135a: the abdomen sites named by the navel.
  ['Abdomen Above Navel','Abdomen Upper Mid'],['Abdomen Below Navel','Abdomen Lower Mid'],
  ['Abdomen Left of Navel','Abdomen Mid Left'],['Abdomen Right of Navel','Abdomen Mid Right'],
  // 136 (update): the coach permission. The AI connection's own "Read only is recommended" is not a coach role.
  [/Read only(?! is recommended)/g,'Watch only'],
  // 137a.
  ['First used date','First used override'],
  // 131a: medicine.
  ['custom medicine','custom medication'],['Custom medicine','Custom medication'],['own medicines','own medications'],
  ['add or edit medicines','add or edit medications'],['Choose medicine','Choose medication'],
  ['Add your own medicine','Add your own medication'],['Total medicine (mg)','Total medication (mg)'],
  ['this medicine from','this medication from'],['Delete medicine','Delete medication'],['Edit medicine','Edit medication'],
  ['Save medicine','Save medication'],['Add medicine','Add medication'],['Load saved medicine','Load saved medication'],
  ['Medicine updated.','Medication updated.'],['Close medicine dialog','Close medication dialog'],
  ['Medicine summary','Medication summary'],['before adding the medicine.','before adding the medication.'],
  [/<label>Medicine(?=<select\b[^>]*\bname="medication_id")/g,'<label>Medication'],['<dt>Medicine</dt>','<dt>Medication</dt>'],
  // The AI connection approval text (settings.keys.dataLeaves) and the MCP chart's heading and empty text.
  ['including medicine, dose,','including medication, dose,'],[/>Medicine level<\/h([14])>/g,'>Medication level</h$1>'],
  ['No medicine level data for this period.','No medication level data for this period.'],
  // Intervals.icu Works with (settings.intervals.worksText).
  ['Companion apps cover the rest: the Intervals.icu Android app for Samsung Health, Fitbit and others, IntervalsWellnessSync or HealthFit for Apple Health, and SmartScaleSync',
    'Companion apps cover the rest: IntervalsWellnessSync or HealthFit for Apple Health, Health Sync for Samsung Health or Fitbit, and SmartScaleSync'],
  // 134e: the hidden description of the Overview row and the visible hint under the dialog's field.
  [/(<div class="daily-rating" data-rating-kind="readiness"><span>Readiness<\/span><div class="feeling-choices" role="group" aria-label="Readiness)(">(?:<button\b[^>]*>[^<]*<\/button>)*<\/div><\/div>)/g,
    '$1" aria-describedby="readiness-panel-hint$2<p id="readiness-panel-hint" class="visually-hidden">Do you feel powerful?</p>'],
  [/(<select\b[^>]*\bname="readiness")([^>]*>(?:(?!<\/select>)[\s\S])*<\/select><\/label>)/g,
    '$1 aria-describedby="readiness-hint"$2<p id="readiness-hint" class="fine">Do you feel powerful?</p>'],
];
export function undoRound5Part2a(html){
  return WORDS.reduce((text,[from,to])=>typeof from==='string'?text.replaceAll(from,to):text.replace(from,to),html);
}
