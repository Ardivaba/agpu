// The original Casino elevator shell, cabin and sliding leaves. Keep their
// shared source origin so the insert stays inside its matching shaft.
export const liftLeafPivots={left:[.8823517775,1.2221490932,.03365962445],right:[1.62882225,1.2221490932,.03365962445]};
export const liftAssets={
  casino_lift_shell:['casino:SM_Bld_Elevator_01',{drop:'_Door_[LR]$',slots:{a_wall:{tex:'hotelwall_04'}}}],
  casino_lift_cabin:['casino:SM_Bld_Elevator_Insert_01',{drop:'_Door_[LR]$'}],
  casino_lift_left:['casino:SM_Bld_Elevator_01',{keep:'_Door_L$',origin:liftLeafPivots.left}],
  casino_lift_right:['casino:SM_Bld_Elevator_01',{keep:'_Door_R$',origin:liftLeafPivots.right}],
};
