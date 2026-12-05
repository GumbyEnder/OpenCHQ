// PB-599 probe (1): instructions whose immediate operand lands in a DS range (default 4xxx..4bxx),
// each printed with its containing function; those functions decompiled to a file.
// Usage: -postScript PB599ImmRange.java <lo_hex> <hi_hex> <outFile>
import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.*;
import ghidra.program.model.address.*;
import ghidra.program.model.listing.*;
import ghidra.program.model.scalar.Scalar;
import ghidra.util.task.ConsoleTaskMonitor;
import java.io.*;
import java.util.*;

public class PB599ImmRange extends GhidraScript {
    public void run() throws Exception {
        String[] a = getScriptArgs();
        long lo = Long.parseLong(a[0].replace("0x",""), 16), hi = Long.parseLong(a[1].replace("0x",""), 16);
        String outFile = a[2];
        Program program = currentProgram;
        TreeSet<Function> funcs = new TreeSet<>((x, y) -> x.getEntryPoint().compareTo(y.getEntryPoint()));
        int hits = 0;
        List<String> lines = new ArrayList<>();
        InstructionIterator it = program.getListing().getInstructions(true);
        while (it.hasNext()) {
            Instruction ins = it.next();
            for (int i = 0; i < ins.getNumOperands(); i++) {
                for (Object o : ins.getOpObjects(i)) {
                    if (!(o instanceof Scalar)) continue;
                    long v = ((Scalar) o).getUnsignedValue();
                    if (v < lo || v >= hi) continue;
                    Function f = getFunctionContaining(ins.getAddress());
                    lines.add(ins.getAddress() + "  " + ins + "  in "
                        + (f == null ? "(no func)" : f.getName() + " @" + f.getEntryPoint()));
                    if (f != null) funcs.add(f);
                    hits++;
                }
            }
        }
        PrintWriter out = new PrintWriter(new BufferedWriter(new FileWriter(outFile)));
        for (String l : lines) out.println(l);
        out.println("/* hits=" + hits + " funcs=" + funcs.size() + " */");
        out.close();
        DecompInterface dec = new DecompInterface();
        dec.openProgram(program);
        ConsoleTaskMonitor mon = new ConsoleTaskMonitor();
        try (PrintWriter d = new PrintWriter(new BufferedWriter(new FileWriter(outFile + ".decompiled.c")))) {
            for (Function f : funcs) {
                DecompileResults res = dec.decompileFunction(f, 120, mon);
                d.printf("/* ==== %s @ %s ==== */%n", f.getName(), f.getEntryPoint());
                if (res.decompileCompleted() && res.getDecompiledFunction() != null)
                    d.println(res.getDecompiledFunction().getC());
                else d.println("/* failed: " + res.getErrorMessage() + " */");
            }
        }
        println("PB599_IMM_OK hits=" + hits + " funcs=" + funcs.size());
    }
}
