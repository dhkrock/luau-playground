local a, b = 0, 1 local out = {} while #out < 10 do out[#out + 1] = a a, b = b, a + b end print(table.concat(out, " "))
