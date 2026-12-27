import { resourcePhoneHref } from "../directory-labels";
import { test } from "node:test";
import assert from "node:assert/strict";
test("a US extension stays out of the call link",()=>{
  for (const ext of [' x12345', ' ext. 005', 'X9', ' extension 123456']) {
    assert.equal(resourcePhoneHref('212-555-0100'+ext), 'tel:2125550100')
    assert.equal(resourcePhoneHref('+1 (212) 555-0100'+ext), 'tel:+12125550100')
  }
  for (const phone of ['211','911','(212) 555-0100','+1-212-555-0100','+44 20 7123 4567']) {
    assert.equal(resourcePhoneHref(phone),'tel:'+phone.replace(/[^\d+]/g,''))
  }
})
