const yesOrNo = [
  { label: "Yes", words: "Yes." },
  { label: "No", words: "No." },
];
const merge = [
  { label: "Merge it", words: "Yes, merge it." },
  { label: "Not yet", words: "Do not merge it yet." },
];
const task = [
  { label: "Done", words: "Done." },
  { label: "Skip it", words: "I will not do this. Continue without it." },
];

const oneMerge = /^(review and )?merge [\w -]+ (#|pull request )\d+\.?$/;
const oneDecision = /^decide (whether|if) /;
const oneTask =
  /^(create|deploy|enable|open|quit|reload|reopen|remove|revoke|sign|try) /;
const more = /[?,;&\n]|\. | (or|and|then|with|also) /;
const judgement = /merg|approv|decide|confirm|review|say|tell|whether/;

export function quickAnswers(request: string, confirmedMerge: boolean) {
  const text = request.toLowerCase();
  if (oneMerge.test(text)) return confirmedMerge ? merge : [];
  if (more.test(text)) return [];
  if (oneDecision.test(text)) return yesOrNo;
  return oneTask.test(text) && !judgement.test(text) ? task : [];
}
