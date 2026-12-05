// PB-599 bounded probe (frodo 13629): three checks in one pass, same fresh import.
// (1) consumer side: instruction sites carrying msg id 216/217 as an immediate, decompiled
// (2) base: every scalar operand or recorded reference equal to the table offset 0x502c (raw code view)
// (3) bound: cmp/sub/and immediates 27 / 204 / 177 / 0xc3, with the containing function named
// Usage: -postScript PB599Probe.java <outDir>
import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.*;
import ghidra.program.model.address.*;
import ghidra.program.model.listing.*;
import ghidra.program.model.scalar.Scalar;
import ghidra.program.model.symbol.*;
import ghidra.util.task.ConsoleTaskMonitor;
import java.io.*;
import java.util.*;

public class PB599Probe extends GhidraScript {
    TreeSet<Function> decompile = new TreeSet<>((a, b) -> a.getEntryPoint().compareTo(b.getEntryPoint()));
    List<String> sites = new ArrayList<>();

    boolean isCodeAddr(Address a) {
        return a != null && currentProgram.getMemory().contains(a)
            && currentProgram.getMemory().getBlock(a).isExecute();
    }

    @Override
    public void run() throws Exception {
        String dir = getScriptArgs()[0];
        new File(dir).mkdirs();
        Program program = currentProgram;
        Listing listing = program.getListing();
        PrintWriter p1 = new PrintWriter(new BufferedWriter(new FileWriter(dir + "/probe1_consumers.txt")));
        PrintWriter p2 = new PrintWriter(new BufferedWriter(new FileWriter(dir + "/probe2_base.txt")));
        PrintWriter p3 = new PrintWriter(new BufferedWriter(new FileWriter(dir + "/probe3_bound.txt")));
        int h1 = 0, h2 = 0, h3ref = 0, h3 = 0;

        // ---- (1) and part of (3): single instruction sweep
        InstructionIterator it = listing.getInstructions(true);
        while (it.hasNext()) {
            Instruction ins = it.next();
            if (!isCodeAddr(ins.getAddress())) continue;
            Function f = getFunctionContaining(ins.getAddress());
            String fn = f == null ? "(no func)" : f.getName() + " @" + f.getEntryPoint();
            String mn = ins.getMnemonicString().toLowerCase();
            for (int i = 0; i < ins.getNumOperands(); i++) {
                for (Object o : ins.getOpObjects(i)) {
                    if (!(o instanceof Scalar)) continue;
                    long v = ((Scalar) o).getUnsignedValue();
                    if (v == 216 || v == 217) {
                        p1.println(ins.getAddress() + "  " + ins + "  in " + fn);
                        h1++;
                        if (f != null) decompile.add(f);
                    }
                    if (v == 0x502c || v == 0x578c || v == 0x32dc) {
                        p2.println("SCALAR " + ins.getAddress() + "  " + ins + "  in " + fn);
                        h2++;
                        if (f != null) decompile.add(f);
                    }
                    if ((mn.startsWith("cmp") || mn.startsWith("sub") || mn.startsWith("and"))
                            && (v == 27 || v == 204 || v == 177 || v == 0xc3)) {
                        p3.println(ins.getAddress() + "  " + ins + "  in " + fn);
                        h3++;
                    }
                }
            }
        }

        // ---- (2) recorded references: target offset 0x502c (any address space, any ref type)
        ReferenceIterator rit = program.getReferenceManager().getReferenceIterator(program.getMinAddress());
        while (rit.hasNext()) {
            Reference r = rit.next();
            Address to = r.getToAddress();
            if (to == null || to.getOffset() != 0x502cL) continue;
            Address from = r.getFromAddress();
            Function f = getFunctionContaining(from);
            Instruction ins = getInstructionAt(from);
            p2.println("REF " + from + " -> " + to + " " + r.getReferenceType()
                    + (ins == null ? "" : "  | " + ins)
                    + (f == null ? " (no func)" : " in " + f.getName() + " @" + f.getEntryPoint()));
            h3ref++;
            if (f != null) decompile.add(f);
        }

        p1.println("/* probe1 hits=" + h1 + " */"); p1.close();
        p2.println("/* probe2 scalar_hits=" + h2 + " ref_hits=" + h3ref + " */"); p2.close();
        p3.println("/* probe3 bound_imm hits=" + h3 + " */"); p3.close();

        // ---- decompile every function touched above, for the consumer-side walk
        DecompInterface dec = new DecompInterface();
        dec.openProgram(program);
        ConsoleTaskMonitor mon = new ConsoleTaskMonitor();
        try (PrintWriter out = new PrintWriter(new BufferedWriter(new FileWriter(dir + "/probe1_decompiled.c")))) {
            for (Function f : decompile) {
                DecompileResults res = dec.decompileFunction(f, 120, mon);
                out.printf("/* ==== %s @ %s (size %d) ==== */%n", f.getName(),
                    f.getEntryPoint(), f.getBody().getNumAddresses());
                if (res.decompileCompleted() && res.getDecompiledFunction() != null) {
                    out.println(res.getDecompiledFunction().getC());
                } else {
                    out.println("/* decompile failed: " + res.getErrorMessage() + " */");
                }
            }
        }
        println("PB599_PROBE_OK p1=" + h1 + " p2scalar=" + h2 + " p2ref=" + h3ref + " p3=" + h3
                + " funcs=" + decompile.size());
    }
}
