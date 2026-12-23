import { sizeFeeder, sizeMotorBranch, sizeTransformer } from '../../../analysis/autoSize.mjs';
import { circuitNode, feederCircuit, motorCircuit, transformerCircuit } from '../../../src/sizing/circuitStrip.mjs';

const xfmr = more => sizeTransformer({ loadKva: 500, primaryVoltage: 13800, secondaryVoltage: 480, phase: '3ph', ...more });
export default {
  drawings: {
    'feeder circuit': size => circuitNode(feederCircuit(sizeFeeder({ loadAmps: 60 })), size),
    'feeder circuit in sets': size => circuitNode(feederCircuit({ loadAmps: 4800.55, sets: 6, conductorSize: '1000 kcmil', material: 'aluminum', ocpdRating: 6000, installedAmpacity: 6250.5 }), size),
    'motor circuit': size => circuitNode(motorCircuit(sizeMotorBranch({ hp: 25, voltage: 460, phase: '3ph' })), size),
    'large motor circuit': size => circuitNode(motorCircuit(sizeMotorBranch({ hp: 500, voltage: 460, phase: '3ph' })), size),
    'transformer circuit': size => circuitNode(transformerCircuit(xfmr()), size),
    'large transformer circuit': size => circuitNode(transformerCircuit(xfmr({ loadKva: 2500 })), size),
  },
};
