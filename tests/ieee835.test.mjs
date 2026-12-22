import assert from "assert";
import ampacityLib from "../ampacity.mjs";

const { ampacity } = ampacityLib;

function describe(name, fn) {
  console.log(name);
  fn();
}
function it(name, fn) {
  try {
    fn();
    console.log("  \u2713", name);
  } catch (err) {
    console.error("  \u2717", name, err.message || err);
    process.exitCode = 1;
  }
}

// Covers ampacity.mjs only. The finite-difference solver the Ductbank page runs
// is checked against exact solutions in tests/ductbankThermalSolver.test.mjs.
describe("IEEE 835 underground benchmarks", () => {
  it("Neher-McGrath ampacity within 5% of IEEE 835", () => {
    const res = ampacity(
      {
        conductor_size: "500 kcmil",
        conductor_material: "Copper",
        insulation_rating: 90,
        voltage_rating: 600,
      },
      {
        soilResistivity: 90,
        ductbankDepth: 36,
        conduit_diameter: 0.1,
        ambient: 20,
      },
    );
    const err = Math.abs(res.ampacity - 392) / 392;
    assert(err <= 0.05);
  });
});
