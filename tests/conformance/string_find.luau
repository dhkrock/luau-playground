print(("hello world"):find("o"), ("hello world"):find("o", 6), ("hello world"):find("o", -3), ("hello"):find(""), ("hello"):find("", 10))
print(("a+b"):find("+", 1, true), ("a.b"):find("%."), ("abc"):find("b()"), ("hello"):find("(l)(l)"))
print(("  trim me  "):match("^%s*(.-)%s*$"), ("key=val"):match("(%w+)=(%w+)"), ("2024"):match("%d%d"), ("abc"):match("x"))
print(("hello"):match(".-"), ("hello"):match(".*"), ("[test]"):match("%[(.*)%]"), ("f(a,b)"):match("%((.-)%)"))
