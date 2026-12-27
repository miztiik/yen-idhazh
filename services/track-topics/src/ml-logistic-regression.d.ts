/** Which parts of ml-logistic-regression, which ships no types, does this service call? */
declare module "ml-logistic-regression" {
  import type { Matrix } from "ml-matrix";
  export default class LogisticRegression {
    constructor(options: { numSteps: number; learningRate: number });
    train(features: Matrix, target: Matrix): void;
    /** One per class in order; each learns the probability of not being its class. */
    classifiers: { weights: Matrix }[];
  }
}
