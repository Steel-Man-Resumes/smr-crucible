import {test} from "node:test";
import assert from "node:assert/strict";
import {panelInstruction, frameTip} from "../interview-panel";
import {buildVoiceSessionConfig} from "../voice-instructions";

test("five panel questions assign a speaker and ask for evidence", () => {
  for (const [i, seat] of ["manager","supervisor","peer","manager","supervisor"].entries())
    assert.ok(panelInstruction(i).includes("\n"+seat+": "));
  assert.match(panelInstruction(2), /handoff/);
  assert.match(panelInstruction(3), /unknown result/);
});
test("panel cannot accidentally initiate disclosure and uses a single voice session", () => {
  const cfg = buildVoiceSessionConfig({config:{interviewType:"panel",includeDisclosure:true}});
  assert.match(cfg.instructions,/fictional interview panel/);
  assert.doesNotMatch(cfg.instructions,/ask professionally about background/);
  assert.match(cfg.instructions,/never rate appearance/i);
  assert.equal(cfg.audio.output.voice,"marin");
  assert.match(buildVoiceSessionConfig({config:{interviewType:"disclosure"}}).instructions,/ask professionally about background/);
  assert.doesNotMatch(buildVoiceSessionConfig({config:{interviewType:"general"}}).instructions,/fictional interview panel/);
});
test("framing only uses box size and location", () => {
  const b={x:40,y:30,width:20,height:40};
  assert.equal(frameTip(100,100,b),"framed");
  assert.equal(frameTip(100,100,{...b,x:0}),"center");
  assert.equal(frameTip(100,100,{...b,height:15}),"closer");
  assert.equal(frameTip(100,100,{...b,height:90}),"back");
  assert.equal(frameTip(0,0,b),"guide");
  assert.equal(frameTip(100,100),"guide");
});
