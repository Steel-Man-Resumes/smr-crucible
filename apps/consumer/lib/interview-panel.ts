// A single session takes turns in three roles. No additional provider calls.
export const seats = ["manager", "supervisor", "peer", "manager", "supervisor"] as const;
const focus = [
  "Ask for one real task and how the candidate learned it.",
  "Follow up on a detail they gave. Ask what they personally did.",
  "Ask about a handoff or a time they needed help on that task.",
  "Ask how they checked the result. Accept an unknown result.",
  "Invite their own question about the job."
];
export function panelInstruction(answerCount?: number) {
  const fixed = typeof answerCount === "number" && Number.isInteger(answerCount) && answerCount >= 0 && answerCount < seats.length;
  const turn = fixed ? seats[answerCount!] + ": " + focus[answerCount!] :
    seats.map((seat, i) => (i+1) + ". " + seat + ": " + focus[i]).join("\n");
  return "Simulate a fictional interview panel. One interviewer speaks per turn. Introduce the speaker by job role each time, in the candidate’s language. Ask one short question, then wait. Build on the last actual answer. If a detail is missing, ask instead of assuming. Never infer honesty, emotions, ability or fit from appearance, accent, speech style or pauses. Do not initiate discussion of records.\n" + turn;
}
export function frameTip(width:number, height:number, box?:{x:number;y:number;width:number;height:number}){
  if (!width || !height || !box) return "guide";
  const x=(box.x+box.width/2)/width, y=(box.y+box.height/2)/height;
  if (box.height/height > .8) return "back";
  if (x < .27 || x > .73 || y < .22 || y > .72) return "center";
  if (box.height/height < .20) return "closer";
  return "framed";
}
