print(string.format("%q", "a\nb\0c\r1"), string.format("%g|%g|%g|%#g", 1e20, 0.0001, 123456789, 1))
print(string.format("%5.1f|%-6.2e|%.0f|%.0f", 3.14159, 1234.5, 2.5, 3.5))
