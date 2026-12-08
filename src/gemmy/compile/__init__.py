"""Compile pipeline: structure + config -> the scene (Scene), as small pure stages.

Stages take plain data and return plain data. The only mutable state lives in `KeyedAssembler` (assemble.py), which
keeps the records in emission order.
"""
