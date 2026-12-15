local people = {{n = "bo", a = 3}, {n = "al", a = 1}, {n = "cy", a = 2}}
table.sort(people, function(x, y) return x.a < y.a end)
for _, p in ipairs(people) do io_ = (io_ or "") .. p.n end print(io_)
