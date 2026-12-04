"""NIST Fundamental Parameters Python Code (Mendenhall, Mullen, Cline; J. Res. NIST 120, 223-251, 2015).

``profile_functions_class.py`` is copied unchanged from GSAS-II (GSASII/NIST_profile). Unlike the rest of
DARA (MIT), it carries NIST's own terms, stated in its header: provided "AS IS", for non-commercial research
use only. DARA uses it to compute instrument line profiles in place of BGMN's GEOMET ray tracing.
"""
from .profile_functions_class import FP_profile

__all__ = ["FP_profile"]
