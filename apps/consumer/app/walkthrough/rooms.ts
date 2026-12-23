import { STEPS, type Step } from "./tour";

export const rooms = [
  { id:"work", label:"Job seeker", question:"Which words on the page can you back up?", scenes:["forge-intro","forge-line","finish-page","finish-checks","record","art-tailor","art-practice","local-help"], action:"Circle one line and tell someone exactly what you did." },
  { id:"staff", label:"Case manager", question:"What can you do before the next appointment?", scenes:["program-today","program-consent","forge-line","finish-checks","art-tailor","art-practice","local-help","program-outcome"], action:"Pick one fictional case and set the next check-in on paper." },
  { id:"proof", label:"Director or funder", question:"What would you count as a placement?", scenes:["program-intro","program-consent","program-today","forge-line","finish-checks","employer-proof","program-outcome","program-proof"], action:"Ask which participants and dates the report covers." },
  { id:"facility", label:"Facility team", question:"Can this lesson run with paper and a pencil?", scenes:["forge-line","finish-page","finish-checks","record","art-practice","local-help","program-consent","program-today"], action:"Try one paper case. Confirm local content and device rules before a pilot." },
  { id:"hire", label:"Employer", question:"What would convince you that someone can do the work?", scenes:["forge-line","finish-checks","art-tailor","art-practice","map","state-montana","employer-proof","local-help"], action:"Check your listing against your current policy and send corrections to Steel Man." },
] as const;

const lines: Partial<Record<Step["scene"],string>> = {
 "forge-intro":"Try the public resume check or sign in to build documents.",
 "forge-line":"Ask what the worker actually did before choosing a stronger verb.",
 "finish-page":"Compare the draft with the facts the worker supplied.",
 "finish-checks":"Resolve the open questions before using the page.",
 record:"Review the wording and keep only work you can explain.",
 "art-tailor":"Match a checked fact to one requirement in the posting.",
 "art-practice":"Rehearse the follow-up without handing over private answers.",
 "local-help":"Call to confirm the ride works for the shift.",
 "program-today":"Pick one person with a follow-up due.",
 "program-consent":"Check required sharing and optional access separately. Activity can show without private answers.",
 "program-outcome":"Record the date and employer only after the placement is confirmed.",
 "program-proof":"Check who is included before using a total.",
 "program-intro":"Choose the next task in the staff workspace.",
 map:"Choose the state where the work happens.",
 "state-montana":"Check the location before relying on a state listing.",
 "employer-proof":"Read the source, date and expiry before drawing a conclusion about an opening."
};
export function sequence(room:typeof rooms[number]):Step[] {
 const middle=room.scenes.map(scene=>{
   const original=STEPS.find(step=>step.scene===scene)!;
   return {...original,body:lines[scene]!,duration:12000};
 });
 return [{...STEPS[0],title:"The Hiring Game",body:room.question,duration:12000},...middle,
 {chapter:middle[middle.length-1].chapter,scene:"close",title:"Try it",body:room.action,duration:12000}];
}
