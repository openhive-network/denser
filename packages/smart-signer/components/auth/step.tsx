import { ReactNode, FC, useContext } from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@hive/ui";
import { Icons } from "@hive/ui/components/icons";
import { StepHeadingContext } from "./step-heading";

export interface StepProps {
    title?: ReactNode;
    /** Shown beside the title, but not part of it, as an info button */
    titleAddon?: ReactNode;
    description?: ReactNode;
    footer?: ReactNode;
    loading?: boolean;
    children?: ReactNode;
}

const Step: FC<StepProps> = ({ children, description, title, titleAddon, footer, loading = false }) => {
    const heading = useContext(StepHeadingContext);
    const titleText = <span id={heading?.titleId} ref={heading?.titleRef}>{title}</span>;
    return (
        <Card className='border-none shadow-none w-full bg-transparent dark:bg-background/95 dark:text-white'>
            {loading &&
                <div className="absolute flex justify-center items-center top-0 left-0 right-0 bottom-0 rounded-md">
                    <div className="absolute top-0 left-0 right-0 bottom-0 bg-black opacity-10 rounded-md" />
                    <Icons.spinner className="animate-spin z-10 text-white" />
                </div>}
            <CardHeader>
                {title && (
                    <CardTitle>
                        {titleAddon ? <span className="flex items-center gap-1">{titleText}{titleAddon}</span> : titleText}
                    </CardTitle>
                )}
                {description && <CardDescription id={heading?.descriptionId}>{description}</CardDescription>}
            </CardHeader>
            <CardContent className='px-6'>
                {children}
            </CardContent>
            {footer &&
                <CardFooter className='px-6'>
                    {footer}
                </CardFooter>}
        </Card>
    )
}

export default Step;