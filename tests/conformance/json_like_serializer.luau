local function ser(v, ind)
  ind = ind or ""
  if type(v) == "table" then
    local keys = {} for k in pairs(v) do keys[#keys + 1] = k end
    table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
    local out = {} for _, k in ipairs(keys) do out[#out + 1] = ind .. "  " .. tostring(k) .. ": " .. ser(v[k], ind .. "  ") end
    return "{\n" .. table.concat(out, ",\n") .. "\n" .. ind .. "}"
  end
  return type(v) == "string" and string.format("%q", v) or tostring(v)
end
print(ser({name = "x", list = {1, 2, {deep = true}}, n = 1.5}))
