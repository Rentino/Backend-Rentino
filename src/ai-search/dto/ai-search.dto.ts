import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsString, MaxLength, MinLength } from "class-validator";

export class AiSearchDto {
  @ApiProperty({
    example: "یه دوربین کانن زیر ۵۰۰ هزار تومن برای ۸ روز می‌خوام",
    maxLength: 500,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString({ message: "متن جستجو باید رشته باشد" })
  @MinLength(1, { message: "متن جستجو را وارد کنید" })
  @MaxLength(500, { message: "متن جستجو حداکثر ۵۰۰ کاراکتر است" })
  query!: string;
}
