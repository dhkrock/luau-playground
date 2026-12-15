local function three() return 1, 2, 3 end local t = {three(), three()} print(#t) local t2 = {(three())} print(#t2)
