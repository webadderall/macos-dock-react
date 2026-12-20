"""Lower selected QuartzCore fragment routines from LLVM IR to JavaScript."""

import json
import re
import struct
import sys


STRUCT = r'%(?:[\w.]+|"[^"]+")'
TYPE = re.compile(
    rf"^(ptr(?: addrspace\(\d+\))?|{STRUCT}|<\d+ x \w+>|<\{{ <4 x half> \}}>|"
    r"\{ <4 x half>, i8 \}|half|float|i\d+|void)\s+"
)
FUNCTION = re.compile(r"^define (.*?) @([^ (]+)\((.*)\).*? \{$")
VECTOR = re.compile(r"<(\d+) x (\w+)>")
ARRAY = re.compile(r"\[(\d+) x (.+)\]")
FLAGS = re.compile(r"^(?:(?:fast|reassoc|nnan|ninf|nsz|arcp|contract|afn|nuw|nsw|nneg|exact|fastcc|tail) )+")
OPERATORS = {"fadd": "+", "fsub": "-", "fmul": "*", "fdiv": "/", "or": "|"}
REFRACTION_FMA = re.compile(
    r"^(  (%\d+) = tail call fast half @air\.saturate\.f16\([^\n]+\) #\d+)\n"
    r"  (%\d+) = fmul fast half \2, (%\d+)\n"
    r"  (%\d+) = fsub fast half \4, \3$",
    re.M,
)
REFRACTION_UV = re.compile(
    r"^  (%\d+) = tail call fast <2 x half> @air\.convert\.f\.v2f16\.f\.v2f32\(<2 x float> %0\) #\d+$",
    re.M,
)
HIGHLIGHT_SOURCE_OVER = re.compile(
    r"^  (%\d+) = fmul fast <4 x half> (%\d+), %5\n"
    r"  (%\d+) = fadd fast <4 x half> \1, (%\d+)$",
    re.M,
)
HIGHLIGHT_RECIPROCAL_SQRT = re.compile(
    r"^  (%\d+) = tail call fast half @air\.sqrt\.f16\(half (%\d+)\) #\d+\n"
    r"  (%\d+) = fdiv fast half 0xH3C00, \1$",
    re.M,
)
HIGHLIGHT_HALF_BINARY = re.compile(r"^  (%\d+) = (fadd|fmul) fast <4 x half> (%\d+), (%\d+)$", re.M)
HIGHLIGHT_BIAS = re.compile(
    r'^  (%\d+) = getelementptr inbounds %"struct\.CA::OGL::Metal::Uniform", '
    r'ptr addrspace\(2\) %4, i64 0, i32 1, i64 4\n'
    r'  (%\d+) = load <4 x half>, ptr addrspace\(2\) \1, [^\n]+$',
    re.M,
)


def lower_refraction(body):
    body = REFRACTION_FMA.sub(r"\1\n  \5 = refraction_fma \2, \4", body)
    uv = REFRACTION_UV.search(body)
    if not uv:
        return body
    # Metal computes the weighted displacement and UV sum in float32.
    body = REFRACTION_UV.sub(r"  \1 = refraction_uv %0", body)
    destination = re.escape(uv[1])
    return re.sub(
        rf"^(  (%\d+) = fmul fast )<2 x half>( %\d+, %\d+)\n"
        rf"(  %\d+ = fadd fast )<2 x half>( (?:{destination}, \2|\2, {destination}))$",
        r"\1<2 x float>\3\n\4<2 x float>\5",
        body,
        flags=re.M,
    )


def lower_highlight(body):
    body = HIGHLIGHT_RECIPROCAL_SQRT.sub(r"  \3 = call half @air.rsqrt.f16(half \2)", body)
    body = HIGHLIGHT_SOURCE_OVER.sub(
        r"  \3 = call <4 x half> @air.fma.v4f16(<4 x half> \2, <4 x half> %5, <4 x half> \4)",
        body,
    )
    bias = HIGHLIGHT_BIAS.search(body)
    if not bias:
        raise ValueError("Missing archived highlight color-matrix bias")
    operations = {match[1]: match for match in HIGHLIGHT_HALF_BINARY.finditer(body)}
    output = next(match for match in operations.values() if match[2] == "fadd" and match[4] == bias[2])
    terms = []
    additions = [output]
    for _ in range(3):
        current = operations[additions[-1][3]]
        additions.append(current)
        terms.append(operations[current[4]])
    terms.append(operations[additions[-1][3]])
    if any(term[2] != "fmul" for term in terms) or any(addition[2] != "fadd" for addition in additions):
        raise ValueError("Unsupported archived highlight color-matrix layout")

    # The native pipeline uses the bias as its initial accumulator, followed
    # by the green, red, blue and alpha columns in half-precision FMAs.
    # Insert the fused chain after the bias has been loaded.
    alpha, blue, green, red = terms
    accumulator = bias[2]
    fused = []
    for addition, term in zip(reversed(additions), (green, red, blue, alpha)):
        fused.append(
            f"  {addition[1]} = call <4 x half> @air.fma.v4f16("
            f"<4 x half> {term[3]}, <4 x half> {term[4]}, <4 x half> {accumulator})"
        )
        accumulator = addition[1]
    body = body[:output.start()] + "\n".join(fused) + body[output.end():]
    dead = {match[1] for match in terms + additions[1:]}
    return HIGHLIGHT_HALF_BINARY.sub(lambda match: "" if match[1] in dead else match[0], body)


def split(text):
    parts, depth, start = [], 0, 0
    for index, char in enumerate(text):
        if char in "<({[":
            depth += 1
        elif char in ">)}]":
            depth -= 1
        elif char == "," and depth == 0:
            parts.append(text[start:index].strip())
            start = index + 1
    return parts + [text[start:].strip()]


def typed(text):
    match = TYPE.match(text)
    if not match or not text[match.end():]:
        raise ValueError(f"Expected typed value: {text}")
    return match[1], text[match.end():]


def scalar_type(kind):
    vector = VECTOR.fullmatch(kind)
    return (int(vector[1]), vector[2]) if vector else (0, kind)


def literal(text, kind=None):
    width, lane = scalar_type(kind or "")
    if text in ("undef", "poison", "zeroinitializer"):
        return f"zero({width})"
    if text.startswith("splat ("):
        lane_kind, value = typed(text[7:-1])
        return f"Array({width}).fill({literal(value, lane_kind)})"
    if width and text.startswith("<"):
        return f"[{', '.join(literal(value, t) for t, value in map(typed, split(text[1:-1])))}]"
    if text.startswith("0xH"):
        return f"fromHalf({int(text[3:], 16)})"
    if text.startswith("0x"):
        value = struct.unpack(">d", bytes.fromhex(text[2:]))[0]
        return repr(value)
    if sampler := re.search(r"@(__air_sampler_state[.\d]*)$", text):
        return json.dumps(sampler[1])
    register = re.search(r"(%\d+)$", text)
    if register:
        return f"r{register[1][1:]}"
    if re.fullmatch(r"[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|true|false", text):
        return text
    raise ValueError(f"Unsupported {lane or 'untyped'} operand: {text}")


def read_value(text):
    kind, operand = typed(text)
    return literal(operand, kind)


def align(value, alignment):
    return (value + alignment - 1) // alignment * alignment


def block_label(label):
    return label if label.isdecimal() else json.dumps(label)


class Types:
    def __init__(self, source):
        self.structs = {
            name: split(fields)
            for name, fields in re.findall(rf"^({STRUCT}) = type \{{ (.*) \}}$", source, re.M)
        }

    def layout(self, kind):
        if kind in self.structs:
            _, size, alignment = self.struct(kind)
            return size, alignment
        if array := ARRAY.fullmatch(kind):
            size, alignment = self.layout(array[2])
            return int(array[1]) * align(size, alignment), alignment
        width, lane = scalar_type(kind)
        size = {"half": 2, "float": 4, "i8": 1}[lane]
        size *= width or 1
        return size, size

    def struct(self, kind):
        size, alignment, offsets = 0, 1, []
        for field in self.structs[kind]:
            field_size, field_alignment = self.layout(field)
            size = align(size, field_alignment)
            offsets.append(size)
            size += field_size
            alignment = max(alignment, field_alignment)
        return offsets, align(size, alignment), alignment

    def pointer(self, args):
        kind, pointer, base, *indices = args
        offset = 0 if base == "i64 0" else int(read_value(base)) * self.layout(kind)[0]
        for index in map(read_value, indices):
            field = int(index)
            if array := ARRAY.fullmatch(kind):
                kind = array[2]
                size, alignment = self.layout(kind)
                offset += field * align(size, alignment)
            elif vector := VECTOR.fullmatch(kind):
                kind = vector[2]
                offset += field * self.layout(kind)[0]
            else:
                offsets, _, _ = self.struct(kind)
                offset += offsets[field]
                kind = self.structs[kind][field]
        return f"offset({read_value(pointer)}, {offset})"


class Function:
    def __init__(self, declaration, body, types, names):
        self.signature = declaration
        self.body = body
        self.types = types
        self.names = names

    def call(self, text):
        match = re.search(r"@([\w.$]+)\((.*)\)(?: #\d+)?$", text)
        if not match:
            raise ValueError(f"Unsupported call: {text}")
        name, raw = match.groups()
        args = ", ".join(map(read_value, split(raw))) if raw else ""
        if name.startswith("air."):
            return f"air({json.dumps(name[4:])}{', ' + args if args else ''})"
        return f"{self.names[name]}({args})"

    def expression(self, op, text):
        text = FLAGS.sub("", text)
        args = split(text)
        if op in OPERATORS:
            kind, left = typed(args[0])
            return f"binary({json.dumps(kind)}, {json.dumps(OPERATORS[op])}, {literal(left, kind)}, {literal(args[1], kind)})"
        if op == "fneg":
            kind, value = typed(text)
            return f"unary({json.dumps(kind)}, value => -value, {literal(value, kind)})"
        if op == "refraction_fma":
            weight, scale = map(literal, args)
            return f'air("fma.f16", -{weight}, {scale}, {scale})'
        if op == "refraction_uv":
            return literal(text)
        if op in ("fcmp", "icmp"):
            predicate, first = args[0].split(" ", 1)
            kind, left = typed(first)
            return f"compare({json.dumps(predicate)}, {literal(left, kind)}, {literal(args[1], kind)})"
        if op in ("fpext", "fptrunc", "zext"):
            value, kind = text.split(" to ")
            return f"convert({json.dumps(kind)}, {read_value(value)})"
        if op == "bitcast" and text.startswith("ptr "):
            return read_value(text.split(" to ", 1)[0])
        if op == "load":
            return f"load({json.dumps(args[0])}, {read_value(args[1])})"
        if op == "getelementptr":
            args[0] = args[0].removeprefix("inbounds ")
            return self.types.pointer(args)
        if op == "call":
            return self.call(text)
        if op == "select":
            return f"select({', '.join(map(read_value, args))})"
        if op == "shufflevector":
            return f"shuffle({', '.join(map(read_value, args))})"
        if op == "insertelement":
            return f"insert({', '.join(map(read_value, args))})"
        if op == "extractelement":
            return f"{read_value(args[0])}[{read_value(args[1])}]"
        if op == "extractvalue":
            return f"{read_value(args[0])}[{literal(args[1])}]"
        if op == "insertvalue" and args[0] == "<{ <4 x half> }> undef" and args[2] == "0":
            return read_value(args[1])
        raise ValueError(f"Unsupported instruction: {op} {text}")

    def emit(self):
        original = self.signature[2]
        args = [re.search(r"%\d+$", arg)[0][1:] for arg in split(self.signature[3])]
        entry = str(len(args))
        blocks = {entry: []}
        current = entry
        registers = []
        for line in self.body:
            if match := re.match(r"^([\w.]+):", line):
                current = match[1]
                blocks[current] = []
            elif line.startswith("  "):
                target, expression = line.strip().split(" = ", 1) if " = " in line else (None, line.strip())
                op, text = FLAGS.sub("", expression).split(" ", 1)
                register = "r" + target[1:] if target else None
                if register:
                    registers.append(register)
                blocks[current].append((register, op, text))

        yield f"  function {self.names[original]}({', '.join('r' + arg for arg in args)}) {{"
        if registers:
            yield "    let " + ", ".join(registers) + ";"
        yield f"    let block = {entry}, previous;"
        yield "    for (;;) switch (block) {"
        for label, instructions in blocks.items():
            label = block_label(label)
            yield f"      case {label}:"
            phis, values = [], []
            for register, op, text in instructions:
                if op != "phi":
                    continue
                kind, incoming = typed(FLAGS.sub("", text))
                pairs = [split(part[1:-1]) for part in split(incoming)]
                branches = [f"previous === {block_label(src[1:])} ? {literal(value, kind)} : "
                            for value, src in pairs[:-1]]
                phis.append(register)
                values.append("".join(branches) + literal(pairs[-1][0], kind))
            if phis:
                yield f"        [{', '.join(phis)}] = [{', '.join(values)}];"
            for register, op, text in instructions:
                if op == "phi":
                    continue
                if op == "br":
                    parts = split(text)
                    target = block_label(parts[0][7:]) if len(parts) == 1 else (
                        f"{read_value(parts[0])} ? {block_label(parts[1][7:])} : {block_label(parts[2][7:])}"
                    )
                    yield f"        previous = {label}; block = {target}; break;"
                elif op == "ret":
                    yield f"        return {read_value(text)};"
                else:
                    result = self.expression(op, text)
                    yield f"        {register + ' = ' if register else ''}{result};"
        yield '      default: throw new Error("Invalid AIR control flow");'
        yield "    }"
        yield "  }"


def lower(source, stage):
    stages = {
        "background": ("createGlassShader", {
            "glass_background_sdf_cr_lph": "glassBackground",
            "_Z25glass_background_base_inl": "glassBackgroundInline",
            "_Z21glass_background_base": "glassBackgroundBase",
            "_Z21compute_sdf_with_mode": "computeSdf",
            "_ZN2CA3OGL5Metal12ShaderUtils_IDhE15supercircle_sdf": "supercircleSdf",
        }, ["glassBackground", "computeSdf"]),
        "highlight": ("createHighlightShader", {
            "_ZN10UberShaderIDhDhE22sdf_key_fill_highlight": "keyFillHighlight",
            "_ZN10UberShaderIDhDhE24sdf_diffuse_kf_highlight": "diffuseKeyFillHighlight",
            "_ZN10UberShaderIDhDhE20vibrant_color_matrix": "vibrantColorMatrix",
            "_ZN10UberShaderIDhDhE26vibrant_color_matrix_sover": "vibrantColorMatrixOver",
            "_ZN2CA3OGL5Metal12ShaderUtils_IDhE21supercircle_sdf_imageILb1": "supercircleImageSdf",
            "_ZN2CA3OGL5Metal12ShaderUtils_IDhE21supercircle_sdf_imageILb0": "uniformSupercircleImageSdf",
            "_ZN2CA3OGL5Metal12ShaderUtils_IDhE15supercircle_sdf": "supercircleSdf",
            "_ZN2CA3OGL5Metal12ShaderUtils_IDhE14rect_sdf_image": "rectImageSdf",
        }, ["diffuseKeyFillHighlight", "keyFillHighlight", "vibrantColorMatrix", "vibrantColorMatrixOver",
            "supercircleImageSdf", "uniformSupercircleImageSdf", "rectImageSdf"]),
        "blur": ("createBlurShader", {
            "_Z29variable_blur_downsample_baseILb0": "variableBlurDownsample",
        }, ["variableBlurDownsample"]),
        "highlight-geometry": ("createHighlightGeometry", {
            "_ZN2CA3OGL5Metal12ShaderUtils_IDhE21supercircle_sdf_imageILb0": "uniformSupercircleImageSdf",
            "_ZN2CA3OGL5Metal12ShaderUtils_IDhE15supercircle_sdf": "supercircleSdf",
            "_ZN2CA3OGL5Metal12ShaderUtils_IDhE14rect_sdf_image": "rectImageSdf",
        }, ["uniformSupercircleImageSdf", "rectImageSdf"]),
        "highlight-corners": ("createArchivedHighlightShader", {
            "TdkfBvcmA3Xhfc_Iscd": "fragment",
        }, ["fragment"]),
        "highlight-edges": ("createArchivedHighlightShader", {
            "TdkfBvcmA3Xhfc_Irsd": "fragment",
        }, ["fragment"]),
    }
    factory, functions, exports = stages[stage]
    bodies = re.findall(r"^(define [^\n]+)\n(.*?)^}", source, re.M | re.S)
    selected = []
    for declaration, body in bodies:
        for prefix, portable in functions.items():
            if f" @{prefix}" in declaration:
                match = FUNCTION.fullmatch(declaration)
                if not match:
                    raise ValueError(f"Unsupported signature for {prefix}")
                selected.append((match, body, portable))
    if len(selected) != len(functions):
        raise ValueError(f"Could not find every {stage} routine in the supplied module.")
    names = {declaration[2]: portable for declaration, _, portable in selected}
    yield f'export function {factory}(runtime) {{'
    yield '  const { air, binary, compare, convert, fromHalf, insert, load, offset, select, shuffle, unary, zero } = runtime;'
    types = Types(source)
    for decl, body, portable in selected:
        if portable == "glassBackgroundBase":
            body = lower_refraction(body)
        if stage in ("highlight-corners", "highlight-edges"):
            body = lower_highlight(body)
        yield from Function(decl, body.splitlines(), types, names).emit()
    yield f'  return {{ {", ".join(exports)} }};'
    yield '}'


if __name__ == "__main__":
    stage = sys.argv[1] if len(sys.argv) == 2 else "background"
    print("\n".join(lower(sys.stdin.read(), stage)))
