import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as panel from "../interview-panel";
import * as feedback from "../interview-feedback";

// Run the real POST handler with an isolated provider, account, allowance and log.
function fixture() {
  const source = readFileSync(new URL("../../app/api/interview-practice/route.ts",import.meta.url),"utf8");
  const compiled = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
  }}).outputText;
  const prompts:string[] = [];
  const identity = (v:unknown)=>v;
  const modules:Record<string,unknown> = {
    "@/lib/interview-panel":panel, "@/lib/interview-feedback":feedback,
    "@/lib/voice-work-context":{}, "@/lib/application-context":{}, "@/components/resume/resumeModel":{},
    "next/server":{NextResponse:Response},
    "@/auth":{auth:async()=>({user:{id:"test"}})},
    "@/lib/withRateLimit":{withRateLimit:identity},
    "@/lib/premium-server":{checkTextPracticeAllowance:async()=>({refuse:false})},
    "@crucible/core":{logDecision:async()=>{},logLabel:identity},
    "@/lib/sanitize":{sanitizeOrEmpty:identity,sanitizeForPrompt:identity},
    "@/lib/context-library":{buildFullContext:()=>""},
    "@/lib/legal-sanitize":{plainPunctuation:identity,logDashSwaps:()=>{}},
    "@/lib/grounding-verify":{}, "@/lib/ai/models":{},
    "@/lib/ai-call":{callAI:async(prompt:string)=>{
      prompts.push(prompt);
      if (!prompt.includes("Return JSON")) return "One more question.";
      return JSON.stringify({closing:"The schedule is unknown. Thanks, the round is over.",feedback:{
        strengths:["Named the task."],improvements:["Describe the handoff."],overall:"Specific.",disclosure_notes:"Unrequested."
      }});
    }}
  };
  const exports:{POST?:(r:Request)=>Promise<Response>}={};
  vm.runInNewContext(compiled,{exports,process:{env:{OPENAI_API_KEY:"fixture"}},require:(name:string)=>{
    if (!(name in modules)) throw Error(name);
    return modules[name];
  }});
  return async (count:number,interviewType="panel",exchangeCount=count,endInterview=false)=>{
    const messages=Array.from({length:count},()=>[
      {role:"assistant",content:"Describe the work."},{role:"user",content:"Counted returns."}
    ]).flat();
    const response=await exports.POST!(new Request("https://example.invalid/practice",{method:"POST",
      body:JSON.stringify({messages,exchangeCount,endInterview,config:{interviewType,includeDisclosure:true}})
    }));
    assert.equal(response.status,200);
    return {prompt:prompts.at(-1)!,body:await response.json()};
  };
}
test("panel text suppresses disclosure, uses actual answers and closes in the feedback field",async()=>{
  const run=fixture();
  for(const [i,seat] of ["supervisor","peer","manager","supervisor"].entries()){
    const {prompt,body}=await run(i+1);
    assert.ok(prompt.includes("\n"+seat+": "));
    assert.doesNotMatch(prompt,/DISCLOSURE ELEMENT|bring up background checks/);
    assert.equal(body.feedback,undefined);
  }
  for(const n of [5,6,7]){
    const {prompt,body}=await run(n,"panel",1);
    assert.match(prompt,/Closing: .*one sentence.*round is over/);
    assert.doesNotMatch(prompt,/Disclosure practice was enabled|manager:|supervisor:|peer:/);
    assert.match(body.response,/round is over/);
    assert.equal(body.feedback.disclosure_notes,null);
  }
  assert.match((await run(2,"panel",2,true)).prompt,/Closing:/);
  assert.match((await run(1,"disclosure")).prompt,/DISCLOSURE ELEMENT/);
  assert.match((await run(1,"behavioral")).prompt,/DISCLOSURE ELEMENT/);
});
