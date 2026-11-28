// OnPhysicsStep: inside the solver, every substep. Lift x gravity upwards (net 0.5 g up) and a fixed drift along s&box X.
[Property] float Lift = 1.5;
[Property] float Drift = 50.0;
[State] int Steps;
void OnPhysicsStep()
{
    sgStepAddForce(vec3(0.0, 0.0, sgStepMass() * 386.09 * Lift));
    vec3 v = sgStepVelocity();
    sgStepSetVelocity(vec3(Drift, v.y, v.z));
    Steps++;
}
