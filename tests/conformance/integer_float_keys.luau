local t = {} t[1] = "a" t[1.0] = "b" t[2^53] = "c" print(t[1], #t, t[2^53])
